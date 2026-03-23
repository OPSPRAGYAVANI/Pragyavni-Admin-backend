const express = require('express');
const bodyParser = require('body-parser');
const dotenv = require('dotenv');
const cors = require('cors');
const path = require('path');
const jwt = require('jsonwebtoken');
const axios = require('axios');
const customerRoutes = require('./routes/customerRoutes');
const projectRoutes = require('./routes/projectRoutes');
const quotationRoutes = require('./routes/quotationRoutes');
const employeeRoutes = require('./routes/employeeRoutes');
const vendorRoutes = require('./routes/serviceRoute');
const paymentRequestRoutes = require('./routes/paymentRequestRoutes');
const preSaleRoutes = require('./routes/preSaleRoutes');
const projectExecutionRoutes = require('./routes/projectExecutionRoutes');
const taskAttendanceRoutes = require('./routes/taskAttendanceRoutes');
const reviewRoutes = require('./routes/reviewRoute');
const attendance = require('./routes/attendanceRoutes');
const invoiceRoutes = require('./routes/InvoiceRoutes');
const purchaseRoutes = require('./routes/purchaseRoutes');
const accountRoutes = require('./routes/accountPayRoutes');
const logRoutes = require('./routes/logRoutes');
const stockRoutes = require('./routes/stockRoutes');
const employeeData = require('./routes/employeeDataRoutes');
const attendances = require('./routes/AttendencesRoutes');
const notification = require('./routes/notificationRoutes');
const leave = require('./routes/leaveRoutes');
const payroll = require('./routes/PayrollRoute');
const wcc = require('./routes/wccRoutes');
const challan = require('./routes/challanRoutes');
const VisitSite = require('./routes/visitSite');
const faceAttendanceRoutes = require('./routes/FaceAttendanceRoute');
const faceEmployeeRoutes = require('./routes/FaceEmployeeRoute');
const assets = require('./routes/PragyavaniAssetsRoutes');
const offerLetter = require('./routes/offerLetterRoutes');
// const paymentReceivedRoutes = require('./routes/paymentReceivedRoutes');

dotenv.config();

const app = express();
const PORT = process.env.PORT || 8005;

const verifyToken = (req, res, next) => {
    const token = req.headers['authorization']?.split(' ')[1];
    if (!token) {
        return res.status(401).json({ message: 'No token provided' });
    }
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        req.user = decoded;
        next();
    } catch (error) {
        console.error('JWT Error:', error.message);
        if (error.name === 'TokenExpiredError') {
            return res.status(401).json({ message: 'Token expired' });
        }
        return res.status(401).json({ message: 'Invalid token' });
    }
};

// Add LocationIQ reverse geocoding endpoint
app.get('/api/locationiq/reverse', cors(), async (req, res) => {
    const { lat, lon } = req.query;
    console.log(`LocationIQ Request: lat=${lat}, lon=${lon}, origin=${req.headers.origin}`);
    if (!lat || !lon || isNaN(lat) || isNaN(lon)) {
        return res.status(400).json({ message: 'Invalid latitude or longitude' });
    }
    try {
        const response = await axios.get(`https://us1.locationiq.com/v1/reverse.php`, {
            params: {
                key: process.env.LOCATIONIQ_API_KEY || "pk.87426da510044cff8bdc6fa7ac726157",
                lat,
                lon,
                format: "json"
            }
        });
        console.log(`LocationIQ Response: ${JSON.stringify(response.data)}`);
        res.json(response.data);
    } catch (err) {
        console.error('LocationIQ Error:', err.message);
        res.status(500).json({ message: 'Failed to fetch location', error: err.message });
    }
});


app.use(bodyParser.json({ limit: '50mb' }));
app.use(bodyParser.urlencoded({ limit: '50mb', extended: true }));

app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') {
        return res.status(413).json({ message: 'Payload too large. Please reduce the size of the request body.' });
    }
    next(err);
});

app.use(cors({
    origin: function (origin, callback) {
        const allowedOrigins = [
            'https://admin.pragyacode.com',
            'http://localhost:3000',
            'http://localhost:5173',
            'http://localhost:5174',
            'http://192.168.1.95:8081',
            'http://122.176.222.220:8081',
            'https://testdomain.pragyacode.com'
        ];
        console.log(`CORS Check - Origin: ${origin}, Allowed: ${allowedOrigins.includes(origin) ? 'Yes' : 'No'}`);
        if (!origin || allowedOrigins.includes(origin)) {
            callback(null, origin || '*');
        } else {
            callback(new Error(`CORS policy: Origin ${origin} not allowed`));
        }
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'User-Email'],
    credentials: true,
    optionsSuccessStatus: 204
}));

app.use((req, res, next) => {
    const { authorization, ...safeHeaders } = req.headers;
    console.log(`Request: ${req.method} ${req.url} from ${req.headers.origin} with headers: ${JSON.stringify(safeHeaders)}`);
    next();
});

app.options('*', cors());

app.use(express.json());

app.use('/Uploads', express.static(path.join(__dirname, 'Uploads')));
app.use('/Uploads/employeeData', express.static(path.join(__dirname, 'Uploads', 'employeeData')));
app.use('/Uploads/payroll', express.static(path.join(__dirname, 'Uploads', 'payroll')));

app.use('/customer', verifyToken, customerRoutes);
app.use('/project', verifyToken, projectRoutes);
app.use('/quotation', verifyToken, quotationRoutes);
app.use('/employee', employeeRoutes);
app.use('/Vendor', verifyToken, vendorRoutes);
app.use('/payment', verifyToken, paymentRequestRoutes);
app.use('/presale', verifyToken, preSaleRoutes);
app.use('/project_execution', verifyToken, projectExecutionRoutes);
app.use('/api', verifyToken, taskAttendanceRoutes);
app.use('/reviewtask', verifyToken, reviewRoutes);
app.use('/api/attendance', verifyToken, attendance);
app.use('/invoice', verifyToken, invoiceRoutes);
app.use('/purchase', verifyToken, purchaseRoutes);
app.use('/accountpay', verifyToken, accountRoutes);
app.use('/activity-logs', verifyToken, logRoutes);
app.use('/stock', verifyToken, stockRoutes);
app.use('/employeedata', verifyToken, employeeData);
app.use('/attendances', attendances);
app.use('/notification', verifyToken, notification);
app.use('/leave', verifyToken, leave);
app.use('/payroll', verifyToken, payroll);
app.use('/wcc', verifyToken, wcc);
app.use('/challan', verifyToken, challan);
app.use('/visit', verifyToken, VisitSite);
app.use('/face-attendance', verifyToken, faceAttendanceRoutes);
app.use('/face-employee', verifyToken, faceEmployeeRoutes);
app.use('/assets', verifyToken, assets);
app.use('/offerletter', verifyToken, offerLetter);
// app.use('/payment-received', verifyToken, paymentReceivedRoutes);

app.use((err, req, res, next) => {
    console.error('Server Error:', err.message, err.stack);
    if (err.message.includes('CORS policy')) {
        return res.status(403).json({ message: 'CORS policy violation', error: err.message });
    }
    res.status(500).json({ message: 'Something went wrong!', error: err.message });
});

app.listen(PORT, () => {
    console.log(`✅ HTTP Server running on port ${PORT}`);
});

module.exports = app;