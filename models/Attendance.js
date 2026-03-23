const sql = require("mssql");
require("dotenv").config();

// Database Config
const config = {
  user: process.env.DB_USER || "sa",
  password: process.env.DB_PASSWORD || "BIO",
  server: process.env.DB_SERVER || "localhost\\SQLEXPRESS",
  database: process.env.DB_NAME || "pragyavani",
  pool: {
    max: 10,
    min: 0,
    idleTimeoutMillis: 30000,
  },
  options: {
    encrypt: false,
    trustServerCertificate: true,
  },
};

// Create Connection Pool
const poolPromise = new sql.ConnectionPool(config)
  .connect()
  .then((pool) => {
    console.log("✅ Connected to MSSQL Database for Attendance");
    return pool;
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed for Attendance: ", err);
    throw err;
  });

// Initialize Attendance Table
async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'attendance')
    BEGIN
      CREATE TABLE attendance (
        id INT IDENTITY(1,1) PRIMARY KEY,
        EmployeeId NVARCHAR(50) NOT NULL,
        EmployeeName NVARCHAR(255) NOT NULL,
        CheckInTime DATETIMEOFFSET NOT NULL,
        CheckOutTime DATETIMEOFFSET NULL,
        WorkHours FLOAT NULL, -- Stored as hours (e.g., 8.5 for 8 hours 30 minutes)
        CreatedBy NVARCHAR(255) NOT NULL,
        CreatedAt DATETIMEOFFSET DEFAULT SYSDATETIMEOFFSET()
      )
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("✅ Attendance table initialized");
  } catch (error) {
    console.error("❌ Error initializing attendance table:", error);
  }
}

// Call initializeTable
initializeTable();

// Export connection
module.exports = poolPromise;