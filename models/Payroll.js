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

// Initialize Payroll Table
async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'payroll')
    BEGIN
      CREATE TABLE payroll (
        id BIGINT PRIMARY KEY,
        employeeId NVARCHAR(50) NOT NULL,
        employeeName NVARCHAR(255) NOT NULL,
        department NVARCHAR(100) NULL,
        month NVARCHAR(7) NOT NULL, -- Format: YYYY-MM
        basic DECIMAL(18,2) NOT NULL,
        hra DECIMAL(18,2) NULL,
        allowances DECIMAL(18,2) NULL,
        deductions DECIMAL(18,2) NULL,
        pf DECIMAL(18,2) NULL,
        esi DECIMAL(18,2) NULL,
        tds DECIMAL(18,2) NULL,
        bankName NVARCHAR(100) NULL,
        accountNo NVARCHAR(50) NULL,
        ifsc NVARCHAR(20) NULL,
        paymentDate NVARCHAR(10) NULL, -- Format: YYYY-MM-DD
        attachments NVARCHAR(MAX) NULL, -- Store file paths as JSON or comma-separated
        status NVARCHAR(20) NOT NULL, -- Pending, Paid, On Hold
        note NVARCHAR(MAX) NULL,
        email NVARCHAR(255) NULL,
        daysWorked INT NULL,
        panNumber NVARCHAR(10) NULL, -- PAN number (e.g., AAAAA9999A)
        createdBy NVARCHAR(255) NOT NULL,
        createdAt DATETIME DEFAULT GETDATE(),
        isActive BIT DEFAULT 1
      )
    END
    ELSE
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'department' AND Object_ID = Object_ID(N'payroll'))
      BEGIN
        ALTER TABLE payroll ADD department NVARCHAR(100) NULL;
        PRINT '✅ department column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'createdAt' AND Object_ID = Object_ID(N'payroll'))
      BEGIN
        ALTER TABLE payroll ADD createdAt DATETIME DEFAULT GETDATE();
        PRINT '✅ createdAt column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'isActive' AND Object_ID = Object_ID(N'payroll'))
      BEGIN
        ALTER TABLE payroll ADD isActive BIT DEFAULT 1;
        PRINT '✅ isActive column added';
      END
      IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'panNumber' AND Object_ID = Object_ID(N'payroll'))
      BEGIN
        ALTER TABLE payroll ADD panNumber NVARCHAR(10) NULL;
        PRINT '✅ panNumber column added';
      END
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("✅ Payroll table initialized");
  } catch (error) {
    console.error("❌ Error initializing table:", error);
  }
}

// Call initializeTable
initializeTable();

// Export connection
module.exports = poolPromise;