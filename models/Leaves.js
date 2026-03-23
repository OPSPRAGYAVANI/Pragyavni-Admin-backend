const sql = require("mssql");
require("dotenv").config();

// Database Config (same as Attendences)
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
    console.log("✅ Connected to MSSQL Database for Leaves");
    return pool;
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed for Leaves: ", err);
    throw err;
  });

// Initialize Leaves Table
async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'Leaves')
    BEGIN
      CREATE TABLE Leaves (
        id INT IDENTITY(1,1) PRIMARY KEY,
        userEmail NVARCHAR(255) NOT NULL,
        leaveType NVARCHAR(10) NOT NULL,
        fromDate DATE NOT NULL,
        toDate DATE NOT NULL,
        reason NVARCHAR(1000) NOT NULL,
        status NVARCHAR(20) DEFAULT 'Pending',
        createdBy NVARCHAR(255) NOT NULL,
        createdAt DATETIME DEFAULT GETDATE(),
        approvedBy NVARCHAR(255) NULL,
        approvedAt DATETIME NULL,
        LeaveId AS ('LV' + RIGHT('000' + CAST(id AS NVARCHAR(10)), 3)) PERSISTED,
        IsActive BIT DEFAULT 1
      )
    END
    ELSE
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'status' AND Object_ID = Object_ID(N'Leaves'))
      BEGIN
        ALTER TABLE Leaves ADD status NVARCHAR(20) DEFAULT 'Pending';
        PRINT '✅ status column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'approvedBy' AND Object_ID = Object_ID(N'Leaves'))
      BEGIN
        ALTER TABLE Leaves ADD approvedBy NVARCHAR(255) NULL;
        PRINT '✅ approvedBy column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'approvedAt' AND Object_ID = Object_ID(N'Leaves'))
      BEGIN
        ALTER TABLE Leaves ADD approvedAt DATETIME NULL;
        PRINT '✅ approvedAt column added';
      END
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("✅ Leaves table initialized");

    // Initialize leave balances
    const initializeBalancesQuery = `
      IF NOT EXISTS (SELECT 1 FROM Leaves WHERE leaveType = 'CL')
      BEGIN
        INSERT INTO Leaves (userEmail, leaveType, fromDate, toDate, reason, status, createdBy, createdAt)
        VALUES ('default@pragyavani.com', 'CL', '2025-01-01', '2025-01-01', 'Initial Balance', 'Approved', 'system', GETDATE());
      END
      IF NOT EXISTS (SELECT 1 FROM Leaves WHERE leaveType = 'EL')
      BEGIN
        INSERT INTO Leaves (userEmail, leaveType, fromDate, toDate, reason, status, createdBy, createdAt)
        VALUES ('default@pragyavani.com', 'EL', '2025-01-01', '2025-01-01', 'Initial Balance', 'Approved', 'system', GETDATE());
      END
      IF NOT EXISTS (SELECT 1 FROM Leaves WHERE leaveType = 'WO')
      BEGIN
        INSERT INTO Leaves (userEmail, leaveType, fromDate, toDate, reason, status, createdBy, createdAt)
        VALUES ('default@pragyavani.com', 'WO', '2025-01-01', '2025-01-01', 'Initial Balance', 'Approved', 'system', GETDATE());
      END
    `;
    await pool.request().query(initializeBalancesQuery);
    console.log("✅ Initial leave balances set");
  } catch (error) {
    console.error("❌ Error initializing table:", error);
  }
}

// Call initializeTable
initializeTable();

// Export connection
module.exports = poolPromise;