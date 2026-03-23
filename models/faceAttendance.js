const sql = require('mssql');
require('dotenv').config();

const config = {
  user: process.env.DB_USER || 'sa',
  password: process.env.DB_PASSWORD || 'BIO',
  server: process.env.DB_SERVER || 'localhost\\SQLEXPRESS',
  database: process.env.DB_NAME || 'pragyavani',
  pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
  options: { encrypt: false, trustServerCertificate: true }
};

const poolPromise = new sql.ConnectionPool(config)
  .connect()
  .then(pool => {
    console.log('✅ Connected to MSSQL Database for Face Attendance');
    return pool;
  })
  .catch(err => {
    console.error('❌ Database Connection Failed for Face Attendance: ', err);
    throw err;
  });

async function initializeTables() {
  const createFaceAttendanceTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'faceAttendence')
    BEGIN
      CREATE TABLE faceAttendence (
        Id INT IDENTITY(1,1) PRIMARY KEY,
        EmployeeId INT NOT NULL,
        Email NVARCHAR(255) NOT NULL,
        CheckIn DATETIME NOT NULL,
        CheckInLocation NVARCHAR(255) NOT NULL,
        CheckOut DATETIME NULL,
        CheckOutLocation NVARCHAR(255) NULL,
        CheckOutEmail NVARCHAR(255) NULL,
        CheckInImage NVARCHAR(MAX) NULL,
        CheckOutImage NVARCHAR(MAX) NULL
      )
    END
  `;
  try {
    const pool = await poolPromise;
    await pool.request().query(createFaceAttendanceTableQuery);
    console.log('✅ faceAttendence table initialized');
  } catch (error) {
    console.error('❌ Error initializing faceAttendence table:', error);
  }
}

initializeTables();

async function logCheckIn(employeeId, email, location, imageBase64 = null) {
  const pool = await poolPromise;
  
  // Validate email
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Invalid email format');
  }

  // Validate that the employee hasn't checked in within the last 24 hours
  const checkRecentCheckInQuery = `
    SELECT COUNT(*) AS count 
    FROM faceAttendence 
    WHERE EmployeeId = @EmployeeId 
    AND CheckIn >= DATEADD(HOUR, -24, GETDATE())
  `;
  const checkResult = await pool.request()
    .input('EmployeeId', sql.Int, employeeId)
    .query(checkRecentCheckInQuery);
  
  if (checkResult.recordset[0].count > 0) {
    throw new Error('Employee has already checked in within the last 24 hours');
  }

  const insertQuery = `
    INSERT INTO faceAttendence (EmployeeId, Email, CheckIn, CheckInLocation${imageBase64 ? ', CheckInImage' : ''}) 
    VALUES (@EmployeeId, @Email, @CheckIn, @CheckInLocation${imageBase64 ? ', @CheckInImage' : ''}); 
    SELECT SCOPE_IDENTITY() AS Id
  `;
  const insertRequest = pool.request()
    .input('EmployeeId', sql.Int, employeeId)
    .input('Email', sql.NVarChar, email)
    .input('CheckIn', sql.DateTime, new Date())
    .input('CheckInLocation', sql.NVarChar, location);
  if (imageBase64) {
    insertRequest.input('CheckInImage', sql.NVarChar, imageBase64);
  }
  const result = await insertRequest.query(insertQuery);
  return result.recordset[0].Id;
}

async function logCheckOut(attendanceId, email, location, imageBase64 = null) {
  const pool = await poolPromise;
  
  // Validate email
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Invalid email format');
  }

  // Validate that the attendance record exists and hasn't been checked out within the last 24 hours
  const checkRecentCheckOutQuery = `
    SELECT CheckOut 
    FROM faceAttendence 
    WHERE Id = @Id 
    AND CheckOut IS NOT NULL 
    AND CheckOut >= DATEADD(HOUR, -24, GETDATE())
  `;
  const checkResult = await pool.request()
    .input('Id', sql.Int, attendanceId)
    .query(checkRecentCheckOutQuery);
  
  if (checkResult.recordset.length > 0) {
    throw new Error('Employee has already checked out within the last 24 hours');
  }

  const updateQuery = `
    UPDATE faceAttendence 
    SET CheckOut = @CheckOut, CheckOutLocation = @CheckOutLocation, CheckOutEmail = @CheckOutEmail${
      imageBase64 ? ', CheckOutImage = @CheckOutImage' : ''
    } 
    WHERE Id = @Id
  `;
  const updateRequest = pool.request()
    .input('Id', sql.Int, attendanceId)
    .input('CheckOut', sql.DateTime, new Date())
    .input('CheckOutLocation', sql.NVarChar, location)
    .input('CheckOutEmail', sql.NVarChar, email);
  if (imageBase64) {
    updateRequest.input('CheckOutImage', sql.NVarChar, imageBase64);
  }
  await updateRequest.query(updateQuery);
}

module.exports = { logCheckIn, logCheckOut, poolPromise };