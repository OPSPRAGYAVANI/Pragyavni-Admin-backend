const express = require('express');
const sql = require('mssql'); // Ensure this is imported
const { logCheckIn, logCheckOut } = require('../models/faceAttendance');
const { matchFaceDescriptor } = require('../models/faceEmployee');

const router = express.Router();

router.post('/checkin', async (req, res) => {
    const { employeeId, email, location, imageBase64, faceDescriptor } = req.body; // faceDescriptor now optional
    try {
        if (!employeeId || !email || !location) {
            return res.status(400).json({ message: 'Missing required fields' });
        }
        let verification = null;
        if (faceDescriptor && Array.isArray(faceDescriptor) && faceDescriptor.length === 128) {
            // Only verify if valid descriptor provided
            const matchResult = await matchFaceDescriptor(faceDescriptor);
            if (!matchResult.isMatch || matchResult.id !== parseInt(employeeId)) {
                return res.status(400).json({ message: 'Face verification failed' });
            }
            verification = { employeeName: matchResult.name, confidence: matchResult.confidence };
        } // Else: Skip verification (trust frontend match)
        const attendanceId = await logCheckIn(employeeId, email, location, imageBase64);
        res.json({ attendanceId, verification });
    } catch (err) {
        console.error('Check-in Error:', err);
        res.status(500).json({ message: 'Failed to check in', error: err.message });
    }
});

router.post('/checkout', async (req, res) => {
    const { attendanceId, email, location, imageBase64, faceDescriptor } = req.body; // Optional
    try {
        if (!attendanceId || !email || !location) {
            return res.status(400).json({ message: 'Missing required fields' });
        }
        let verification = null;
        if (faceDescriptor && Array.isArray(faceDescriptor) && faceDescriptor.length === 128) {
            // Fetch employeeId from attendance record
            const pool = await require('../models/faceAttendance').poolPromise;
            const recordResult = await pool.request().input('Id', sql.Int, attendanceId).query('SELECT EmployeeId FROM faceAttendence WHERE Id = @Id');
            if (recordResult.recordset.length === 0) {
                return res.status(404).json({ message: 'Attendance record not found' });
            }
            const expectedEmployeeId = recordResult.recordset[0].EmployeeId;
            const matchResult = await matchFaceDescriptor(faceDescriptor);
            if (!matchResult.isMatch || matchResult.id !== expectedEmployeeId) {
                return res.status(400).json({ message: 'Face verification failed for checkout' });
            }
            verification = { employeeName: matchResult.name, confidence: matchResult.confidence };
        } // Else: Skip
        await logCheckOut(attendanceId, email, location, imageBase64);
        res.json({ message: 'Checked out', verification });
    } catch (err) {
        console.error('Check-out Error:', err);
        res.status(500).json({ message: 'Failed to check out', error: err.message });
    }
});

router.get('/getAll', async (req, res) => {
    try {
        const pool = await require('../models/faceAttendance').poolPromise;
        const result = await pool.request().query(`
            SELECT Id, EmployeeId, Email, CheckIn, CheckInLocation, CheckOut, CheckOutLocation, CheckOutEmail, CheckInImage, CheckOutImage
            FROM faceAttendence
        `);
        res.json(result.recordset);
    } catch (err) {
        console.error('Get All Attendance Error:', err);
        res.status(500).json({ message: 'Failed to fetch attendance records', error: err.message });
    }
});

router.get('/get', async (req, res) => {
    const { email } = req.query;
    try {
        if (!email) {
            return res.status(400).json({ message: 'Missing required field: email' });
        }
        const pool = await require('../models/faceAttendance').poolPromise;
        const result = await pool.request()
            .input('email', sql.NVarChar, email)
            .query(`
                SELECT Id, EmployeeId, Email, CheckIn, CheckInLocation, CheckOut, CheckOutLocation, CheckOutEmail, CheckInImage, CheckOutImage
                FROM faceAttendence
                WHERE Email = @email
            `);
        res.json(result.recordset);
    } catch (err) {
        console.error('Get Attendance by Email Error:', err);
        res.status(500).json({ message: 'Failed to fetch attendance records', error: err.message });
    }
});

module.exports = router;