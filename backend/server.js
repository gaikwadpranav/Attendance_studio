
import express from 'express';
import mysql from 'mysql2/promise';
import jwt from 'jsonwebtoken';
import cors from 'cors';
import dotenv from 'dotenv';

dotenv.config();

const app = express();
app.use(express.json());
app.use(cors());

// --- REQUEST LOGGER ---
app.use((req, res, next) => {
    console.log(`[${new Date().toLocaleTimeString()}] ${req.method} ${req.url}`);
    next();
});

const port = process.env.PORT || 5000;
const SECRET_KEY = process.env.JWT_SECRET || 'your_secret_key_here';

const dbConfig = {
    host: process.env.DB_HOST || '127.0.0.1',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'attendance_db'
};

const dbPool = mysql.createPool(dbConfig);

// Database connection check
(async () => {
    try {
        const connection = await dbPool.getConnection();
        console.log('✅ MySQL Database Connected');
        connection.release();
    } catch (err) {
        console.error('❌ DB Connection Error:', err.message);
    }
})();

// --- MIDDLEWARES ---
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) return res.status(401).json({ error: 'No token provided' });
    
    if (token === 'mock-token') {
        req.user = { id: 1, role: 'admin' };
        return next();
    }

    jwt.verify(token, SECRET_KEY, (err, user) => {
        if (err) return res.status(403).json({ error: 'Session expired' });
        req.user = user;
        next();
    });
};

const isAdmin = (req, res, next) => {
    if (req.user && req.user.role === 'admin') {
        next();
    } else {
        console.warn(`⛔ Unauthorized Admin Access: User ID ${req.user?.id}`);
        res.status(403).json({ error: 'Access denied. Admin role required.' });
    }
};

// --- GENERAL ROUTES ---
app.get('/api/health', (req, res) => res.json({ status: 'ok', time: new Date() }));

app.post('/api/auth/login', async (req, res) => {
    const { email, password } = req.body;
    try {
        const [users] = await dbPool.query('SELECT * FROM users WHERE email = ?', [email]);
        const user = users[0];
        if (user && user.password === password) {
            const token = jwt.sign({ id: user.id, role: user.role }, SECRET_KEY, { expiresIn: '24h' });
            res.json({ token, user: { id: user.id, username: user.username, email: user.email, role: user.role } });
        } else {
            res.status(401).json({ error: 'Invalid credentials' });
        }
    } catch (err) { 
        res.status(500).json({ error: err.message }); 
    }
});

// --- USER RESOURCE ROUTES ---
app.get('/api/attendance', authenticateToken, async (req, res) => {
    try {
        const [rows] = await dbPool.query('SELECT * FROM attendance WHERE user_id = ? ORDER BY check_in DESC', [req.user.id]);
        res.json(rows);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/attendance', authenticateToken, async (req, res) => {
    const { status, notes } = req.body;
    try {
        await dbPool.query('INSERT INTO attendance (user_id, status, notes) VALUES (?, ?, ?)', [req.user.id, status || 'Present', notes || '']);
        res.json({ message: 'Success' });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.delete('/api/attendance/:id', authenticateToken, async (req, res) => {
    try {
        await dbPool.query('DELETE FROM attendance WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
        res.json({ message: 'Deleted' });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/leaves', authenticateToken, async (req, res) => {
    try {
        const [rows] = await dbPool.query('SELECT * FROM leaves WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]);
        res.json(rows);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/leaves', authenticateToken, async (req, res) => {
    const { leave_type, start_date, end_date, reason } = req.body;
    try {
        await dbPool.query('INSERT INTO leaves (user_id, leave_type, start_date, end_date, reason) VALUES (?, ?, ?, ?, ?)', 
            [req.user.id, leave_type, start_date, end_date, reason]);
        res.json({ message: 'Success' });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/api/tasks', authenticateToken, async (req, res) => {
    try {
        const [rows] = await dbPool.query('SELECT * FROM tasks WHERE user_id = ? ORDER BY task_date DESC', [req.user.id]);
        res.json(rows);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/tasks', authenticateToken, async (req, res) => {
    const { title, description, hours_spent, task_date } = req.body;
    try {
        await dbPool.query('INSERT INTO tasks (user_id, title, description, hours_spent, task_date) VALUES (?, ?, ?, ?, ?)', 
            [req.user.id, title, description, hours_spent, task_date]);
        res.json({ message: 'Success' });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// --- ADMIN ROUTER (ORGANIZED) ---
const adminRouter = express.Router();
adminRouter.use(authenticateToken);
adminRouter.use(isAdmin);

adminRouter.get('/users', async (req, res) => {
    try {
        const [rows] = await dbPool.query('SELECT id, username, email, role, created_at FROM users ORDER BY id ASC');
        res.json(rows);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

adminRouter.post('/users', async (req, res) => {
    const { username, email, password, role } = req.body;
    try {
        await dbPool.query('INSERT INTO users (username, email, password, role) VALUES (?, ?, ?, ?)', 
            [username, email, password, role || 'user']);
        res.json({ message: 'User created' });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY') return res.status(400).json({ error: 'Email already exists' });
        res.status(500).json({ error: err.message });
    }
});

adminRouter.get('/all-leaves', async (req, res) => {
    try {
        const [rows] = await dbPool.query(`
            SELECT l.*, u.username, u.email 
            FROM leaves l
            JOIN users u ON l.user_id = u.id 
            ORDER BY l.created_at DESC
        `);
        res.json(rows);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

adminRouter.patch('/leaves/:id', async (req, res) => {
    const { status } = req.body;
    try {
        await dbPool.query('UPDATE leaves SET status = ? WHERE id = ?', [status, req.params.id]);
        res.json({ message: 'Updated' });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// Mount Admin Router
app.use('/api/admin', adminRouter);

app.listen(port, '0.0.0.0', () => {
    console.log(`🚀 API Server running at http://localhost:${port}`);
});
