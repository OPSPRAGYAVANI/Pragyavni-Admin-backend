const sql = require("mssql");
require("dotenv").config();

const config = {
  user: process.env.DB_USER || "sa",
  password: process.env.DB_PASSWORD || "BIO",
  server: process.env.DB_SERVER || "localhost\\SQLEXPRESS",
  database: process.env.DB_NAME || "pragyavani",
  options: {
    encrypt: false,
    trustServerCertificate: true,
  },
  pool: {
    max: 10,
    min: 0,
    idleTimeoutMillis: 30000,
  },
};

const poolPromise = new sql.ConnectionPool(config)
  .connect()
  .then((pool) => {
    console.log("Connected to MSSQL Database (Reviews)");
    return pool;
  })
  .catch((err) => {
    console.error("Database Connection Failed (Reviews): ", err);
    process.exit(1);
  });

// Initialize / Migrate Table to new structure
async function initializeTable() {
  const query = `
    IF EXISTS (SELECT * FROM sys.tables WHERE name = 'reviews')
    BEGIN
    CREATE TABLE reviews (
      id INT IDENTITY(1,1) PRIMARY KEY,
      employeeId NVARCHAR(50) NOT NULL,
      employeeName NVARCHAR(255) NOT NULL,
      dateOfJoining NVARCHAR(50) NOT NULL,
      department NVARCHAR(255) NOT NULL,
      jobTitle NVARCHAR(255) NOT NULL,
      reportingManager NVARCHAR(255) NOT NULL,
      location NVARCHAR(255) NOT NULL,
      reviewFrom NVARCHAR(50) NOT NULL,
      reviewTo NVARCHAR(50) NOT NULL,

      -- Original 5 parameters
      processImplementationScore DECIMAL(3,1) NOT NULL DEFAULT 0,
      processImplementationComments NVARCHAR(200) NULL,
      taskMonitoringScore DECIMAL(3,1) NOT NULL DEFAULT 0,
      taskMonitoringComments NVARCHAR(200) NULL,
      costCuttingScore DECIMAL(3,1) NOT NULL DEFAULT 0,
      costCuttingComments NVARCHAR(200) NULL,
      clientVendorRelationScore DECIMAL(3,1) NOT NULL DEFAULT 0,
      clientVendorRelationComments NVARCHAR(200) NULL,
      dailyMeetingScore DECIMAL(3,1) NOT NULL DEFAULT 0,
      dailyMeetingComments NVARCHAR(200) NULL,
      
      -- New parameters
      ownershipScore DECIMAL(3,1) NOT NULL DEFAULT 0,
      ownershipComments NVARCHAR(200) NULL,
      timeDisciplineScore DECIMAL(3,1) NOT NULL DEFAULT 0,
      timeDisciplineComments NVARCHAR(200) NULL,
      clarityOfDecisionScore DECIMAL(3,1) NOT NULL DEFAULT 0,
      clarityOfDecisionComments NVARCHAR(200) NULL,
      measurabilityScore DECIMAL(3,1) NOT NULL DEFAULT 0,
      measurabilityComments NVARCHAR(200) NULL,
      innovationImprovementScore DECIMAL(3,1) NOT NULL DEFAULT 0,
      innovationImprovementComments NVARCHAR(200) NULL,

      totalMarks DECIMAL(5,1) NOT NULL, -- Now out of 100
      managerComments NVARCHAR(500) NULL,
      nextMonthGoals NVARCHAR(500) NULL,
      createdBy NVARCHAR(255) NOT NULL,
      createdAt DATETIME DEFAULT GETDATE()
    );
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(query);
    console.log("Reviews table recreated with updated schema (10 parameters)");
  } catch (err) {
    console.error("Error initializing reviews table:", err);
  }
}

initializeTable();

module.exports = poolPromise;
