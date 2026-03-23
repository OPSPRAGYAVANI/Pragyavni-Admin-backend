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
    console.log('✅ Connected to MSSQL Employee Database');
    return pool;
  })
  .catch((err) => {
    console.error('❌ Employee Database Connection Failed:', err.message);
    throw new Error(`Database connection failed: ${err.message}`);
  });

// Define full access permissions
const fullAccessPermissions = {
  Dashboard: ["view", "edit", "delete"],
  Customers: ["view", "edit", "delete"],
  Vendor: ["view", "edit", "delete"],
  ServiceVendor: ["view", "edit", "delete"],
  MaterialVendor: ["view", "edit", "delete"],
  Quotation: ["view", "edit", "delete"],
  Project: ["view", "edit"],
  PaymentRequest: ["view", "edit", "delete"],
  CustomerPortal: ["view", "edit", "delete"],
  Account: ["view", "edit", "delete"],
  HR: ["view", "edit", "delete"],
  User: ["view", "edit", "delete"],
  Sales: ["view", "edit", "delete"],
  Purchase: ["view", "edit", "delete"],
  SiteEngineer: ["view", "edit", "delete"],
  PerformanceReview: ["view", "edit", "delete"],
  Setting: ["view", "edit", "delete"],
  Invoice: ["view", "edit", "delete"], 
  client: ["view", "edit", "delete"],
  Stock: ["view", "edit", "delete"],
  Wcc: ["view", "edit", "delete"],
  Challan: ["view", "edit", "delete"],
  VisitReport: ["view", "edit", "delete"],
};

async function initializeTable() {
  try {
    const pool = await poolPromise;
    const createTableQuery = `
      IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'employees')
      BEGIN
        CREATE TABLE employees (
          id INT IDENTITY(1,1) PRIMARY KEY,
          name NVARCHAR(255) NOT NULL,
          email NVARCHAR(255) NOT NULL UNIQUE,
          mobileNumber NVARCHAR(20) NOT NULL,
          reportingManager NVARCHAR(255),
          empId NVARCHAR(50) NULL,
          internshipId NVARCHAR(50) NULL,
          joiningDate DATE NOT NULL,
          password NVARCHAR(255) NOT NULL,
          employeeType NVARCHAR(50) NOT NULL CHECK (employeeType IN ('Administrator', 'Manager', 'Regular', 'Contractor', 'full times', 'internship')),
          department NVARCHAR(100),
          jobTitle NVARCHAR(100),
          accessAllowed NVARCHAR(MAX),
          isActive BIT NOT NULL DEFAULT 1,
          createdAt DATETIME DEFAULT GETDATE()
        );
        PRINT '✅ Employees table created';
      END
      ELSE
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'accessAllowed' AND Object_ID = Object_ID(N'employees'))
        BEGIN
          ALTER TABLE employees ADD accessAllowed NVARCHAR(MAX);
          PRINT '✅ accessAllowed column added';
        END
        IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'department' AND Object_ID = Object_ID(N'employees'))
        BEGIN
          ALTER TABLE employees ADD department NVARCHAR(100);
          PRINT '✅ department column added';
        END
        IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'jobTitle' AND Object_ID = Object_ID(N'employees'))
        BEGIN
          ALTER TABLE employees ADD jobTitle NVARCHAR(100);
          PRINT '✅ jobTitle column added';
        END
        IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'isActive' AND Object_ID = Object_ID(N'employees'))
        BEGIN
          ALTER TABLE employees ADD isActive BIT NOT NULL DEFAULT 1;
          PRINT '✅ isActive column added';
        END
        IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE Name = N'internshipId' AND Object_ID = Object_ID(N'employees'))
        BEGIN
          ALTER TABLE employees ADD internshipId NVARCHAR(50);
          PRINT '✅ internshipId column added';
        END
        -- Update the check constraint to include new employee types
        DECLARE @constraintName NVARCHAR(128);
        SELECT @constraintName = name 
        FROM sys.check_constraints 
        WHERE parent_object_id = OBJECT_ID('employees') AND definition LIKE '%employeeType%';
        
        IF @constraintName IS NOT NULL
        BEGIN
          EXEC('ALTER TABLE employees DROP CONSTRAINT ' + @constraintName);
          PRINT '✅ Old employeeType constraint dropped';
        END
        
        ALTER TABLE employees ADD CONSTRAINT CK_employeeType 
        CHECK (employeeType IN ('Administrator', 'Manager', 'Regular', 'Contractor', 'full times', 'internship'));
        PRINT '✅ Updated employeeType constraint added';
        
        PRINT '✅ Employees table and columns already exist or updated';
      END

      -- Create OTP Verifications table
      IF NOT EXISTS (SELECT * FROM sys.tables WHERE name = 'otp_verifications')
      BEGIN
        CREATE TABLE otp_verifications (
          id INT IDENTITY(1,1) PRIMARY KEY,
          email NVARCHAR(255) NOT NULL,
          otp NVARCHAR(6) NOT NULL,
          createdAt DATETIME DEFAULT GETDATE(),
          expiresAt DATETIME NOT NULL,
          isUsed BIT NOT NULL DEFAULT 0,
          CONSTRAINT FK_otp_email FOREIGN KEY (email) REFERENCES employees(email)
        );
        PRINT '✅ OTP Verifications table created';
      END
    `;

    await pool.request().query(createTableQuery);

    const insertDefaultAdminQuery = `
      IF NOT EXISTS (SELECT 1 FROM employees WHERE email = 'manoj@pragyavani.com')
      BEGIN
        INSERT INTO employees (name, email, mobileNumber, reportingManager, empId, joiningDate, password, employeeType, department, jobTitle, accessAllowed, isActive)
        VALUES ('Manoj', 'manoj@pragyavani.com', '9876543210', NULL, 'EMP0001', '2025-01-01', 'Manoj@189178', 'Administrator', 'Administration', 'Chief Administrator', @accessAllowed, 1);
        PRINT '✅ Default admin user (manoj@pragyavani.com) inserted';
      END
      ELSE
      BEGIN
        UPDATE employees
        SET name = 'Manoj',
            mobileNumber = '9876543210',
            reportingManager = NULL,
            empId = 'EMP0001',
            joiningDate = '2025-01-01',
            password = 'Manoj@189178',
            employeeType = 'Administrator',
            department = 'Administration',
            jobTitle = 'Chief Administrator',
            accessAllowed = @accessAllowed,
            isActive = 1
        WHERE email = 'manoj@pragyavani.com';
        PRINT '✅ Default admin user (manoj@pragyavani.com) updated';
      END
    `;

    await pool
      .request()
      .input("accessAllowed", sql.NVarChar(sql.MAX), JSON.stringify(fullAccessPermissions))
      .query(insertDefaultAdminQuery);
    console.log("✅ Employees and OTP tables and default user initialization completed");
  } catch (error) {
    console.error("❌ Error initializing tables or default user:", error.message);
    throw error;
  } 
}

initializeTable().catch((err) => console.error("Initialization failed:", err));

module.exports = poolPromise;