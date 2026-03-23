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

// Initialize Database Tables
async function initializeTables() {
  const createPreSaleTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'presale_data')
    BEGIN
      CREATE TABLE presale_data (
        id INT IDENTITY(1,1) PRIMARY KEY,
        Source NVARCHAR(100),
        CompanyName NVARCHAR(255) NOT NULL,
        PersonName NVARCHAR(255) NOT NULL,
        MailId NVARCHAR(255) NOT NULL,
        MobileNumber NVARCHAR(50) NOT NULL,
        Designation NVARCHAR(100) NOT NULL,
        Location NVARCHAR(255) NOT NULL,
        DealIn NVARCHAR(255),
        RequirementDetails NVARCHAR(MAX),
        LastDiscussionDetails NVARCHAR(MAX),
        LastDiscussionByPS NVARCHAR(255),
        DiscussionDateTime DATETIME,
        PossibilityPercentage NVARCHAR(10),
        NextCallSchedule DATETIME,
        Status NVARCHAR(100),
        AssignedTo NVARCHAR(255) DEFAULT 'Unassigned',
        CreatedBy NVARCHAR(255) NOT NULL,
        FormattedPreSaleId AS ('PSS' + RIGHT('0000' + CAST(id AS NVARCHAR(10)), 4)) PERSISTED
      )
    END
  `;

  const createTargetTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'targets')
    BEGIN
      CREATE TABLE targets (
        id INT IDENTITY(1,1) PRIMARY KEY,
        name NVARCHAR(255) NOT NULL,
        title NVARCHAR(255) NOT NULL,
        goal NVARCHAR(255) NOT NULL,
        fromDate DATE NOT NULL,
        deadline DATE NOT NULL,
        createdBy NVARCHAR(255) NOT NULL,
        createdAt DATETIME DEFAULT GETDATE()
      )
    END
  `;

  const createIncentiveTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'incentives')
    BEGIN
      CREATE TABLE incentives (
        id INT IDENTITY(1,1) PRIMARY KEY,
        name NVARCHAR(255) NOT NULL,
        title NVARCHAR(255) NOT NULL,
        dateFrom DATE NOT NULL,
        dateTo DATE NOT NULL,
        percentage DECIMAL(5,2) NOT NULL,
        createdBy NVARCHAR(255) NOT NULL,
        createdAt DATETIME DEFAULT GETDATE()
      )
    END
  `;

  const createClosedDealIncentiveBillingTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'sales_ClosedealIncentiveBilling')
    BEGIN
      CREATE TABLE sales_ClosedealIncentiveBilling (
        id INT IDENTITY(1,1) PRIMARY KEY,
        CustomerName NVARCHAR(255) NOT NULL,
        CustomerInvoiceNo NVARCHAR(100) NOT NULL,
        BillingAmt DECIMAL(18,2) NOT NULL,
        InvoiceDate DATE NOT NULL,
        BaseAmt DECIMAL(18,2) NOT NULL,
        createdBy NVARCHAR(255) NOT NULL,
        createdAt DATETIME DEFAULT GETDATE()
      )
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createPreSaleTableQuery);
    await pool.request().query(createTargetTableQuery);
    await pool.request().query(createIncentiveTableQuery);
    await pool.request().query(createClosedDealIncentiveBillingTableQuery);
    console.log("✅ All tables initialized (presale_data, targets, incentives, sales_ClosedealIncentiveBilling)");
  } catch (error) {
    console.error("❌ Error initializing tables:", error);
  }
}

// Call initializeTables
initializeTables();

module.exports = poolPromise;