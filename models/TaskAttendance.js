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
    console.log("✅ Connected to MSSQL Database for TaskAttendance");
    return pool;
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed for TaskAttendance: ", err);
    throw err;
  });

// Initialize Tables
async function initializeTables() {
  const createTasksTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'tasks')
    BEGIN
      CREATE TABLE tasks (
        id INT IDENTITY(1,1) PRIMARY KEY,
        formattedTaskId AS ('TSK' + RIGHT('000' + CAST(id AS NVARCHAR(10)), 3)) PERSISTED,
        taskName NVARCHAR(255) NOT NULL,
        status NVARCHAR(50) NOT NULL DEFAULT 'Pending',
        userEmail NVARCHAR(255) NOT NULL,
        createdBy NVARCHAR(255) NOT NULL,
        createdAt DATETIMEOFFSET DEFAULT SYSDATETIMEOFFSET(),
        comment NVARCHAR(1000) NULL
      )
    END
  `;

  const createAttendanceTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'attendance')
    BEGIN
      CREATE TABLE attendance (
        id INT IDENTITY(1,1) PRIMARY KEY,
        userEmail NVARCHAR(255) NOT NULL,
        taskId INT NOT NULL,
        checkInTime DATETIMEOFFSET NOT NULL,
        checkOutTime DATETIMEOFFSET NULL,
        createdBy NVARCHAR(255) NOT NULL,
        createdAt DATETIMEOFFSET DEFAULT SYSDATETIMEOFFSET(),
        FOREIGN KEY (taskId) REFERENCES tasks(id) ON DELETE CASCADE
      )
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTasksTableQuery);
    console.log("✅ Tasks table initialized");
    await pool.request().query(createAttendanceTableQuery);
    console.log("✅ Attendance table initialized");
  } catch (error) {
    console.error("❌ Error initializing tables:", error);
  }
}

// Call initializeTables
initializeTables();

// Export connection
module.exports = poolPromise;