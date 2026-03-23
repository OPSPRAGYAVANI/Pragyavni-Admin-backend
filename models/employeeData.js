const sql = require('mssql');
require('dotenv').config();

const config = {
  user: process.env.DB_USER || 'sa',
  password: process.env.DB_PASSWORD || 'BIO',
  server: process.env.DB_SERVER || 'localhost\\SQLEXPRESS',
  database: process.env.DB_NAME || 'employeeData',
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
    console.log('Connected to MSSQL for EmployeeData');
    return pool;
  })
  .catch((err) => {
    console.error('Database Connection Failed: ', err);
    throw err;
  });

async function initializeTable() {
  const pool = await poolPromise;

  // Step 1: Create table if it doesn't exist (with all columns including family contacts)
  const createTableQuery = `
    IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'employeeData')
    BEGIN
      CREATE TABLE employeeData (
        id INT IDENTITY(1,1) PRIMARY KEY,
        fullName NVARCHAR(255) NOT NULL,
        gender NVARCHAR(50),
        dateOfBirth NVARCHAR(50),
        contactNumber NVARCHAR(15),
        alternateContact NVARCHAR(15),
        email NVARCHAR(255),
        profilePhoto NVARCHAR(255),
        address NVARCHAR(255),
        city NVARCHAR(100),
        state NVARCHAR(100),
        pincode NVARCHAR(10),
        employeeId NVARCHAR(50) NOT NULL,
        designation NVARCHAR(100),
        department NVARCHAR(100),
        joiningDate NVARCHAR(50),
        employmentType NVARCHAR(50),
        employeeStatus NVARCHAR(50),
        reportingManager NVARCHAR(255),
        workLocation NVARCHAR(100),
        accessLevel NVARCHAR(50),
        bankName NVARCHAR(100),
        bankAccountNumber NVARCHAR(50),
        bankAccountDocument NVARCHAR(255),
        ifscCode NVARCHAR(20),
        panNumber NVARCHAR(20),
        panFront NVARCHAR(255),
        panBack NVARCHAR(255),
        aadhaarNumber NVARCHAR(20),
        aadhaarFront NVARCHAR(255),
        aadhaarBack NVARCHAR(255),
        offerLetter NVARCHAR(255),
        mastersDegree NVARCHAR(100),
        mastersRollNo NVARCHAR(50),
        mastersPercentage NVARCHAR(10),
        mastersYear NVARCHAR(10),
        mastersDocument NVARCHAR(255),
        bachelorsDegree NVARCHAR(100),
        bachelorsRollNo NVARCHAR(50),
        bachelorsPercentage NVARCHAR(10),
        bachelorsYear NVARCHAR(10),
        bachelorsDocument NVARCHAR(255),
        intermediateBoard NVARCHAR(100),
        intermediateRollNo NVARCHAR(50),
        intermediatePercentage NVARCHAR(10),
        intermediateYear NVARCHAR(10),
        intermediateDocument NVARCHAR(255),
        highSchoolBoard NVARCHAR(100),
        highSchoolRollNo NVARCHAR(50),
        highSchoolPercentage NVARCHAR(10),
        highSchoolYear NVARCHAR(10),
        highSchoolDocument NVARCHAR(255),
        assets NVARCHAR(MAX),

        -- Family Contact 1
        familyName1      NVARCHAR(255),
        familyRelation1  NVARCHAR(100),
        familyContact1   NVARCHAR(15),
        familyAddress1   NVARCHAR(255),

        -- Family Contact 2
        familyName2      NVARCHAR(255),
        familyRelation2  NVARCHAR(100),
        familyContact2   NVARCHAR(15),
        familyAddress2   NVARCHAR(255),

        -- Family Contact 3
        familyName3      NVARCHAR(255),
        familyRelation3  NVARCHAR(100),
        familyContact3   NVARCHAR(15),
        familyAddress3   NVARCHAR(255),

        -- Family Contact 4
        familyName4      NVARCHAR(255),
        familyRelation4  NVARCHAR(100),
        familyContact4   NVARCHAR(15),
        familyAddress4   NVARCHAR(255),

        createdBy NVARCHAR(255) NOT NULL,
        createdAt DATETIME DEFAULT GETDATE(),
        isActive BIT DEFAULT 1
      )
      PRINT 'Table employeeData created with family contact fields.'
    END
    ELSE
    BEGIN
      PRINT 'Table employeeData already exists. Checking for missing family contact columns...'
    END
  `;

  // Step 2: Add missing family contact columns if table exists
  const alterTableQueries = [
    // Family Contact 1
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyName1')
     ALTER TABLE employeeData ADD familyName1 NVARCHAR(255);`,
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyRelation1')
     ALTER TABLE employeeData ADD familyRelation1 NVARCHAR(100);`,
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyContact1')
     ALTER TABLE employeeData ADD familyContact1 NVARCHAR(15);`,
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyAddress1')
     ALTER TABLE employeeData ADD familyAddress1 NVARCHAR(255);`,

    // Family Contact 2
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyName2')
     ALTER TABLE employeeData ADD familyName2 NVARCHAR(255);`,
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyRelation2')
     ALTER TABLE employeeData ADD familyRelation2 NVARCHAR(100);`,
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyContact2')
     ALTER TABLE employeeData ADD familyContact2 NVARCHAR(15);`,
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyAddress2')
     ALTER TABLE employeeData ADD familyAddress2 NVARCHAR(255);`,

    // Family Contact 3
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyName3')
     ALTER TABLE employeeData ADD familyName3 NVARCHAR(255);`,
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyRelation3')
     ALTER TABLE employeeData ADD familyRelation3 NVARCHAR(100);`,
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyContact3')
     ALTER TABLE employeeData ADD familyContact3 NVARCHAR(15);`,
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyAddress3')
     ALTER TABLE employeeData ADD familyAddress3 NVARCHAR(255);`,

    // Family Contact 4
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyName4')
     ALTER TABLE employeeData ADD familyName4 NVARCHAR(255);`,
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyRelation4')
     ALTER TABLE employeeData ADD familyRelation4 NVARCHAR(100);`,
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyContact4')
     ALTER TABLE employeeData ADD familyContact4 NVARCHAR(15);`,
    `IF NOT EXISTS (SELECT * FROM sys.columns WHERE object_id = OBJECT_ID('employeeData') AND name = 'familyAddress4')
     ALTER TABLE employeeData ADD familyAddress4 NVARCHAR(255);`,
  ];

  try {
    // Execute CREATE TABLE (or skip if exists)
    await pool.request().query(createTableQuery);

    // Execute ALTER TABLE statements to add missing columns
    for (const query of alterTableQueries) {
      await pool.request().query(query);
    }

    console.log('EmployeeData table initialized and family contact fields added (if missing).');
  } catch (error) {
    console.error('Error initializing/altering employeeData table:', error);
    throw error;
  }
}

initializeTable();

module.exports = poolPromise;