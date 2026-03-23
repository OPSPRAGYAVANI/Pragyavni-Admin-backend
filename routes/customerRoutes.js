const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/Customer");
const router = express.Router();
const { sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs"); // Import saveLog

// Function to extract name from email
const getCreatedByName = (email) => {
  if (!email) return 'N/A';
  return email.split('@')[0]; // Extracts name before '@' symbol (e.g., 'kishan' from 'kishan@pragyavani.com')
};

// Function to fetch reporting manager's email
const getReportingManagerEmail = async (userEmail, pool) => {
  try {
    const result = await pool
      .request()
      .input("email", sql.NVarChar, userEmail)
      .query(`
        SELECT reportingManager
        FROM employees
        WHERE email = @email
      `);

    if (result.recordset.length === 0) {
      console.warn(`No employee found for email: ${userEmail}`);
      return null;
    }

    const reportingManagerName = result.recordset[0].reportingManager;
    if (!reportingManagerName) {
      console.warn(`No reporting manager for ${userEmail}`);
      return null;
    }

    // Fetch the email of the reporting manager
    const managerResult = await pool
      .request()
      .input("name", sql.NVarChar, reportingManagerName)
      .query(`
        SELECT email
        FROM employees
        WHERE name = @name
      `);

    if (managerResult.recordset.length === 0) {
      console.warn(`No employee found for reporting manager: ${reportingManagerName}`);
      return null;
    }

    return managerResult.recordset[0].email;
  } catch (error) {
    console.error("Error fetching reporting manager:", error);
    return null;
  }
};

// Add customer
router.post("/addcustomer", async (req, res) => {
  try {
    const { CustomerName, CustomerAddress, POCName, ContactNumber, EmailId, GSTNumber, createdBy } = req.body;
    // Use createdBy from request body or header, fallback to 'unknown@pragyavani.com'
    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    if (!CustomerName || !CustomerAddress || !POCName || !ContactNumber || !EmailId) {
      return res.status(400).json({ message: "Please fill all required fields" });
    }
    if (GSTNumber && GSTNumber.length > 15) {
      return res.status(400).json({ message: "GST Number must be 15 characters or fewer" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("CustomerName", sql.NVarChar, CustomerName)
      .input("CustomerAddress", sql.NVarChar, CustomerAddress)
      .input("POCName", sql.NVarChar, POCName)
      .input("ContactNumber", sql.NVarChar, ContactNumber)
      .input("EmailId", sql.NVarChar, EmailId)
      .input("GSTNumber", sql.NVarChar, GSTNumber || null)
      .input("CreatedBy", sql.NVarChar, userEmail)
      .input("CustomerLoginPassword", sql.NVarChar, 'Normal@2025')
      .query(`
        INSERT INTO customers (CustomerName, CustomerAddress, POCName, ContactNumber, EmailId, GSTNumber, CreatedBy, CustomerLoginPassword)
        OUTPUT INSERTED.CustomerID AS CustomerID
        VALUES (@CustomerName, @CustomerAddress, @POCName, @ContactNumber, @EmailId, @GSTNumber, @CreatedBy, @CustomerLoginPassword)
      `);

    const customerID = result.recordset[0].CustomerID;

    // Log the create action
    await saveLog(req, "CREATE_CUSTOMER", "Customer", {
      customerID,
      CustomerName,
      EmailId,
      ContactNumber,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com']; // CC userEmail if manager exists, always include pragya and manoj

    // Email notification
    const subject = `New Customer Added: ${CustomerName} by ${createdByName}`;
    const description = `New Customer Added: ${CustomerName}\nCreated By: ${createdByName || 'N/A'}\nCustomer ID: ${customerID}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(201).json({
      message: "Customer added successfully",
      data: { CustomerID: customerID, CreatedBy: createdByName, ...req.body, CustomerLoginPassword: 'Normal@2025' },
    });
  } catch (error) {
    // Log the failed create action
    await saveLog(req, "CREATE_CUSTOMER_FAILED", "Customer", {
      CustomerName: req.body.CustomerName,
      EmailId: req.body.EmailId,
      ContactNumber: req.body.ContactNumber,
      error: error.message,
    });
    console.error("Add Customer Error:", error);
    res.status(500).json({ message: "Failed to add customer", error: error.message });
  }
});

// Get all customers
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query("SELECT * FROM customers");
    const data = result.recordset || [];

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_CUSTOMERS", "Customer", {
      recordCount: data.length,
    });

    res.status(200).json({ data });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ALL_CUSTOMERS_FAILED", "Customer", {
      error: error.message,
    });
    console.error("Get All Customers Error:", error);
    res.status(500).json({ message: "Failed to fetch customers", error: error.message });
  }
});

// Delete customer
router.post("/delete/:id", async (req, res) => {
  try {
    const { createdBy } = req.body;
    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;

    // Fetch customer details before deletion
    const customerResult = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT CustomerName, FormattedCustomerId FROM customers WHERE CustomerID = @id");

    if (customerResult.recordset.length === 0) {
      await saveLog(req, "DELETE_CUSTOMER", "Customer", {
        customerID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Customer not found" });
    }

    const { CustomerName, FormattedCustomerId } = customerResult.recordset[0];

    // Perform deletion
    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("DELETE FROM customers WHERE CustomerID = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_CUSTOMER", "Customer", {
        customerID: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Customer not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_CUSTOMER", "Customer", {
      customerID: req.params.id,
      CustomerName,
      FormattedCustomerId,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com']; // CC userEmail if manager exists, always include pragya and manoj

    // Email notification
    const subject = `Customer Deleted: ${CustomerName} by ${createdByName}`;
    const description = `Customer Deleted: ${CustomerName}\nDeleted By: ${createdByName || 'N/A'}\nCustomer ID: ${FormattedCustomerId}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Customer deleted successfully" });
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_CUSTOMER_FAILED", "Customer", {
      customerID: req.params.id,
      error: error.message,
    });
    console.error("Delete Customer Error:", error);
    res.status(500).json({ message: "Failed to delete customer", error: error.message });
  }
});

// Update customer
router.post("/update", async (req, res) => {
  try {
    const { id, CustomerName, CustomerAddress, POCName, ContactNumber, EmailId, GSTNumber, createdBy, CustomerLoginPassword } = req.body;
    if (!id) {
      return res.status(400).json({ message: "Customer ID is required for update" });
    }

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("CustomerName", sql.NVarChar, CustomerName)
      .input("CustomerAddress", sql.NVarChar, CustomerAddress)
      .input("POCName", sql.NVarChar, POCName)
      .input("ContactNumber", sql.NVarChar, ContactNumber)
      .input("EmailId", sql.NVarChar, EmailId)
      .input("GSTNumber", sql.NVarChar, GSTNumber || null)
      .input("CreatedBy", sql.NVarChar, userEmail)
      .input("CustomerLoginPassword", sql.NVarChar, CustomerLoginPassword || 'Normal@2025')
      .query(`
        UPDATE customers 
        SET CustomerName = @CustomerName, CustomerAddress = @CustomerAddress, POCName = @POCName,
            ContactNumber = @ContactNumber, EmailId = @EmailId, GSTNumber = @GSTNumber, CreatedBy = @CreatedBy,
            CustomerLoginPassword = @CustomerLoginPassword
        WHERE CustomerID = @id
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_CUSTOMER", "Customer", {
        customerID: id,
        found: false,
      });
      return res.status(404).json({ message: "Customer not found" });
    }

    // Log the update action
    await saveLog(req, "UPDATE_CUSTOMER", "Customer", {
      customerID: id,
      CustomerName,
      EmailId,
      ContactNumber,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com']; // CC userEmail if manager exists, always include pragya and manoj

    // Email notification
    const subject = `Customer Updated: ${CustomerName} by ${createdByName}`;
    const description = `Customer Updated: ${CustomerName}\nCreated By: ${createdByName || 'N/A'}\nCustomer ID: ${id}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Customer updated successfully" });
  } catch (error) {
    // Log the failed update action
    await saveLog(req, "UPDATE_CUSTOMER_FAILED", "Customer", {
      customerID: req.body.id,
      CustomerName: req.body.CustomerName,
      EmailId: req.body.EmailId,
      ContactNumber: req.body.ContactNumber,
      error: error.message,
    });
    console.error("Update Customer Error:", error);
    res.status(500).json({ message: "Failed to update customer", error: error.message });
  }
});

// Update customer password
router.post("/updatePassword", async (req, res) => {
  try {
    const { id, CustomerLoginPassword, createdBy } = req.body;
    if (!id || !CustomerLoginPassword) {
      return res.status(400).json({ message: "Customer ID and new password are required" });
    }

    const userEmail = createdBy || req.headers['user-email'] || 'unknown@pragyavani.com';
    const createdByName = getCreatedByName(userEmail);

    const pool = await poolPromise;

    // Fetch customer details for logging and notification
    const customerResult = await pool
      .request()
      .input("id", sql.Int, id)
      .query("SELECT CustomerName, EmailId FROM customers WHERE CustomerID = @id");

    if (customerResult.recordset.length === 0) {
      await saveLog(req, "UPDATE_CUSTOMER_PASSWORD", "Customer", {
        customerID: id,
        found: false,
      });
      return res.status(404).json({ message: "Customer not found" });
    }

    const { CustomerName, EmailId } = customerResult.recordset[0];

    // Update password
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("CustomerLoginPassword", sql.NVarChar, CustomerLoginPassword)
      .input("CreatedBy", sql.NVarChar, userEmail)
      .query(`
        UPDATE customers 
        SET CustomerLoginPassword = @CustomerLoginPassword, CreatedBy = @CreatedBy
        WHERE CustomerID = @id
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_CUSTOMER_PASSWORD", "Customer", {
        customerID: id,
        found: false,
      });
      return res.status(404).json({ message: "Customer not found" });
    }

    // Log the update password action
    await saveLog(req, "UPDATE_CUSTOMER_PASSWORD", "Customer", {
      customerID: id,
      CustomerName,
      EmailId,
      found: true,
    });

    // Prepare email recipients
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
    const cc = reportingManagerEmail ? [userEmail, 'pragya@pragyavani.com', 'manoj@pragyavani.com'] : ['pragya@pragyavani.com', 'manoj@pragyavani.com'];

    // Email notification
    const subject = `Customer Password Updated: ${CustomerName} by ${createdByName}`;
    const description = `Customer Password Updated for: ${CustomerName}\nUpdated By: ${createdByName || 'N/A'}\nCustomer ID: ${id}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });

    res.status(200).json({ message: "Customer password updated successfully" });
  } catch (error) {
    // Log the failed update password action
    await saveLog(req, "UPDATE_CUSTOMER_PASSWORD_FAILED", "Customer", {
      customerID: req.body.id,
      CustomerName: req.body.CustomerName,
      EmailId: req.body.EmailId,
      error: error.message,
    });
    console.error("Update Customer Password Error:", error);
    res.status(500).json({ message: "Failed to update customer password", error: error.message });
  }
});

// Customer login endpoint
router.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: "Email and password are required" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("email", sql.NVarChar, email)
      .input("password", sql.NVarChar, password)
      .query(`
        SELECT CustomerID AS id, CustomerName AS name, EmailId AS email, ContactNumber AS mobileNumber, POCName AS contactPerson
        FROM Customers
        WHERE EmailId = @email AND CustomerLoginPassword = @password
      `);

    if (result.recordset.length === 0) {
      await saveLog(req, "CUSTOMER_LOGIN", "Customer", {
        email,
        success: false,
        reason: "Invalid email or password",
      });
      return res.status(401).json({ message: "Invalid email or password" });
    }

    const customer = {
      ...result.recordset[0],
      userType: "Customer",
      accessAllowed: {
        SiteEngineer: ["view", "edit"],
        SiteEngineerForm: ["view", "edit"],
      },
    };

    // Log the successful login action
    await saveLog(req, "CUSTOMER_LOGIN", "Customer", {
      email,
      customerID: customer.id,
      success: true,
    });

    res.status(200).json({
      message: "Customer login successful",
      data: customer,
    });
  } catch (error) {
    // Log the failed login action
    await saveLog(req, "CUSTOMER_LOGIN_FAILED", "Customer", {
      email: req.body.email,
      error: error.message,
    });
    console.error("Customer Login Error:", error.message);
    res.status(500).json({ message: "Customer login failed", error: error.message });
  }
});

module.exports = router;