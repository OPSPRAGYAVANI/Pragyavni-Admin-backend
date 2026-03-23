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
    console.log("✅ Connected to MSSQL Database");
    return pool;
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed: ", err);
    throw err;
  });

// Initialize Attendences Table
async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'Attendences')
    BEGIN
      CREATE TABLE Attendences (
        id INT IDENTITY(1,1) PRIMARY KEY,
        userEmail NVARCHAR(255) NOT NULL,
        checkInTime DATETIME NOT NULL,
        checkOutTime DATETIME NULL,
        checkinLocationLat FLOAT NULL,
        checkinLocationLong FLOAT NULL,
        checkoutLocationLat FLOAT NULL,
        checkoutLocationLong FLOAT NULL,
        checkinFace NVARCHAR(MAX) NULL,
        checkoutFace NVARCHAR(MAX) NULL,
        createdBy NVARCHAR(255) NOT NULL,
        createdAt DATETIME DEFAULT GETDATE(),
        WorkHours AS (
          CASE 
            WHEN checkOutTime IS NOT NULL 
            THEN DATEDIFF(HOUR, checkInTime, checkOutTime)
            ELSE NULL 
          END
        ) PERSISTED,
        AttendenceId AS ('ATT' + RIGHT('000' + CAST(id AS NVARCHAR(10)), 3)) PERSISTED,
        IsActive BIT DEFAULT 1
      )
      PRINT '✅ Attendences table created';
    END
    ELSE
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'WorkHours' AND Object_ID = Object_ID(N'Attendences'))
      BEGIN
        ALTER TABLE Attendences ADD WorkHours AS (
          CASE 
            WHEN checkOutTime IS NOT NULL 
            THEN DATEDIFF(HOUR, checkInTime, checkOutTime)
            ELSE NULL 
          END
        ) PERSISTED;
        PRINT '✅ WorkHours column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'createdAt' AND Object_ID = Object_ID(N'Attendences'))
      BEGIN
        ALTER TABLE Attendences ADD createdAt DATETIME DEFAULT GETDATE();
        PRINT '✅ createdAt column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'IsActive' AND Object_ID = Object_ID(N'Attendences'))
      BEGIN
        ALTER TABLE Attendences ADD IsActive BIT DEFAULT 1;
        PRINT '✅ IsActive column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'checkinLocationLat' AND Object_ID = Object_ID(N'Attendences'))
      BEGIN
        ALTER TABLE Attendences ADD checkinLocationLat FLOAT NULL;
        PRINT '✅ checkinLocationLat column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'checkinLocationLong' AND Object_ID = Object_ID(N'Attendences'))
      BEGIN
        ALTER TABLE Attendences ADD checkinLocationLong FLOAT NULL;
        PRINT '✅ checkinLocationLong column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'checkoutLocationLat' AND Object_ID = Object_ID(N'Attendences'))
      BEGIN
        ALTER TABLE Attendences ADD checkoutLocationLat FLOAT NULL;
        PRINT '✅ checkoutLocationLat column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'checkoutLocationLong' AND Object_ID = Object_ID(N'Attendences'))
      BEGIN
        ALTER TABLE Attendences ADD checkoutLocationLong FLOAT NULL;
        PRINT '✅ checkoutLocationLong column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'checkinFace' AND Object_ID = Object_ID(N'Attendences'))
      BEGIN
        ALTER TABLE Attendences ADD checkinFace NVARCHAR(MAX) NULL;
        PRINT '✅ checkinFace column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'checkoutFace' AND Object_ID = Object_ID(N'Attendences'))
      BEGIN
        ALTER TABLE Attendences ADD checkoutFace NVARCHAR(MAX) NULL;
        PRINT '✅ checkoutFace column added';
      END
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("✅ Attendences table initialized successfully");
  } catch (error) {
    console.error("❌ Error initializing table:", error);
  }
}

// Call initializeTable
initializeTable();

// Export connection
module.exports = poolPromise;