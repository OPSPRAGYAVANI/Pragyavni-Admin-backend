const sql = require("mssql");
require("dotenv").config();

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

async function initializeTables() {
  const createTablesQuery = `
    -- Miscellaneous Requests Table
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'miscellaneous_requests')
    BEGIN
      CREATE TABLE miscellaneous_requests (
        id INT IDENTITY(1,1) PRIMARY KEY,
        purpose NVARCHAR(255) NOT NULL,
        amount DECIMAL(10,2) NOT NULL,
        gst NVARCHAR(20) NOT NULL,
        accountId INT NOT NULL,
        documentPaths NVARCHAR(MAX) NOT NULL, -- Changed from documentPath to documentPaths (JSON array)
        createdBy NVARCHAR(255) NOT NULL,
        status NVARCHAR(50) NOT NULL DEFAULT 'Pending for Approval',
        createdAt DATETIME DEFAULT GETDATE(),
        updatedAt DATETIME DEFAULT GETDATE(),
        ApprovedBy NVARCHAR(255) NULL,
        RejectedBy NVARCHAR(255) NULL,
        CONSTRAINT CHK_Misc_Status CHECK (status IN ('Approved', 'Pending for Approval', 'Payment Done', 'Rejected'))
      )
    END
    ELSE
    BEGIN
      -- Check if documentPath column exists and rename it to documentPaths
      IF EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('miscellaneous_requests') AND name = 'documentPath')
      BEGIN
        EXEC sp_rename 'miscellaneous_requests.documentPath', 'documentPaths', 'COLUMN'
      END
    END

    -- Project Requests Table
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'project_requests')
    BEGIN
      CREATE TABLE project_requests (
        id INT IDENTITY(1,1) PRIMARY KEY,
        projectId NVARCHAR(255) NOT NULL,
        remarks NVARCHAR(255) NULL, -- Added remarks column
        amount DECIMAL(10,2) NOT NULL,
        gst NVARCHAR(20) NOT NULL,
        accountId INT NOT NULL,
        documentPaths NVARCHAR(MAX) NOT NULL, -- Changed from documentPath to documentPaths (JSON array)
        createdBy NVARCHAR(255) NOT NULL,
        status NVARCHAR(50) NOT NULL DEFAULT 'Pending for Approval',
        createdAt DATETIME DEFAULT GETDATE(),
        updatedAt DATETIME DEFAULT GETDATE(),
        ApprovedBy NVARCHAR(255) NULL,
        RejectedBy NVARCHAR(255) NULL,
        CONSTRAINT CHK_Proj_Status CHECK (status IN ('Approved', 'Pending for Approval', 'Payment Done', 'Rejected'))
      )
    END
    ELSE
    BEGIN
      -- Check if documentPath column exists and rename it to documentPaths
      IF EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('project_requests') AND name = 'documentPath')
      BEGIN
        EXEC sp_rename 'project_requests.documentPath', 'documentPaths', 'COLUMN'
      END
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTablesQuery);
    console.log("✅ Payment request tables (miscellaneous_requests and project_requests) initialized");
  } catch (error) {
    console.error("❌ Error initializing payment request tables:", error);
  }
}

initializeTables();

module.exports = poolPromise;
