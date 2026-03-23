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

async function initializeTable() {
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'project_execution')
    BEGIN
      CREATE TABLE project_execution (
        id INT IDENTITY(1,1) PRIMARY KEY,
        projectId NVARCHAR(50),
        sitePics NVARCHAR(MAX), -- JSON array of file paths
        layoutFile NVARCHAR(255),
        progressPics NVARCHAR(MAX), -- JSON array of file paths
        deliveryChallan NVARCHAR(255),
        completionPics NVARCHAR(MAX), -- JSON array of file paths
        wcc NVARCHAR(255),
        workStatus INT,
        dailyWork NVARCHAR(MAX),
        createdBy NVARCHAR(255) NOT NULL,
        createdAt DATETIME DEFAULT GETDATE(),
        status NVARCHAR(50) DEFAULT 'OPEN'
      )
    END
  `;

  try {
    const pool = await poolPromise;
    await pool.request().query(createTableQuery);
    console.log("✅ Project Execution table initialized");
  } catch (error) {
    console.error("❌ Error initializing table:", error);
    throw error; // Rethrow to catch in server startup
  }
}

initializeTable();

module.exports = poolPromise;