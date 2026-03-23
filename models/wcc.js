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
    console.log("✅ Connected to MSSQL Database for WCC");
    return pool;
  })
  .catch((err) => {
    console.error("❌ Database Connection Failed for WCC: ", err);
    throw err;
  });

// Initialize WCC and WCC_Items Tables
async function initializeTables() {
  const createWccTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'wcc')
    BEGIN
      CREATE TABLE wcc (
        id INT IDENTITY(1,1) PRIMARY KEY,
        certificateNo NVARCHAR(50) NOT NULL UNIQUE,
        projectID NVARCHAR(50) NOT NULL,
        customerName NVARCHAR(255) NOT NULL,
        poNumber NVARCHAR(50) NULL,
        workStatus NVARCHAR(50) NOT NULL,
        placeOfWork NVARCHAR(255) NOT NULL,
        workLocation NVARCHAR(255) NOT NULL,
        deliveryAddress NVARCHAR(MAX) NOT NULL,
        completionDate DATE NULL,
        createdBy NVARCHAR(255) NOT NULL,
        createdAt DATETIME DEFAULT GETDATE(),
        isActive BIT DEFAULT 1
      )
    END
    ELSE
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'projectID' AND Object_ID = Object_ID(N'wcc'))
      BEGIN
        ALTER TABLE wcc ADD projectID NVARCHAR(50) NOT NULL DEFAULT '';
        PRINT '✅ projectID column added to wcc';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'createdAt' AND Object_ID = Object_ID(N'wcc'))
      BEGIN
        ALTER TABLE wcc ADD createdAt DATETIME DEFAULT GETDATE();
        PRINT '✅ createdAt column added to wcc';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'isActive' AND Object_ID = Object_ID(N'wcc'))
      BEGIN
        ALTER TABLE wcc ADD isActive BIT DEFAULT 1;
        PRINT '✅ isActive column added to wcc';
      END
    END
  `;

  const createWccItemsTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'wcc_items')
    BEGIN
      CREATE TABLE wcc_items (
        id INT IDENTITY(1,1) PRIMARY KEY,
        wccId INT NOT NULL,
        itemDescription NVARCHAR(255) NOT NULL,
        unit NVARCHAR(50) NOT NULL,
        quantity INT NOT NULL,
        FOREIGN KEY (wccId) REFERENCES wcc(id) ON DELETE CASCADE
      )
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createWccTableQuery);
    await pool.request().query(createWccItemsTableQuery);
    console.log("✅ WCC and WCC_Items tables initialized");
  } catch (error) {
    console.error("❌ Error initializing WCC tables:", error);
  }
}

// Call initializeTables
initializeTables();

// Export connection
module.exports = poolPromise;