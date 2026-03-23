const express = require("express");
const sql = require("mssql");
const jwt = require("jsonwebtoken");
const poolPromise = require("../models/Employee");
const customerPoolPromise = require("../models/Customer");
const vendorPoolPromise = require("../models/service");
const router = express.Router();
const { sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs");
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
// Customer access permissions
const customerAccessPermissions = {
  client: ["view", "edit"],
};
// Vendor access permissions
const vendorAccessPermissions = {
  SiteEngineer: ["view", "edit"],
};
// JWT Verification Middleware
const verifyToken = (req, res, next) => {
  const token = req.headers["authorization"]?.split(" ")[1]; // Expecting "Bearer <token>"
  if (!token) {
    return res.status(401).json({ message: "No token provided" });
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded; // Attach decoded user data to request
    next();
  } catch (error) {
    console.error("JWT Error:", error.message);
    if (error.name === "TokenExpiredError") {
      return res.status(401).json({ message: "Token expired" });
    }
    return res.status(401).json({ message: "Invalid token" });
  }
};
// Function to extract name from email
const getCreatedByName = (email) => {
  if (!email) return "N/A";
  return email.split("@")[0];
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
    if (!result.recordset || result.recordset.length === 0) {
      console.warn(`No employee found for email: ${userEmail}`);
      return null;
    }
    const reportingManagerName = result.recordset[0].reportingManager;
    if (!reportingManagerName) {
      console.warn(`No reporting manager for ${userEmail}`);
      return null;
    }
    const managerResult = await pool
      .request()
      .input("name", sql.NVarChar, reportingManagerName)
      .query(`
        SELECT email
        FROM employees
        WHERE name = @name
      `);
    if (!managerResult.recordset || managerResult.recordset.length === 0) {
      console.warn(`No reporting manager found for: ${reportingManagerName}`);
      return null;
    }
    return managerResult.recordset[0].email;
  } catch (error) {
    console.error("Error fetching reporting manager:", {
      message: error.message,
      stack: error.stack,
      userEmail,
    });
    return null;
  }
};
// Generate OTP
const generateOTP = () => {
  return Math.floor(100000 + Math.random() * 900000).toString(); // 6-digit OTP
};
// Forgot Password Endpoint (Modified)
router.post("/forgot-password", async (req, res) => {
  try {
    const { email, otp, newPassword, confirmPassword } = req.body;
    
    if (!email) {
      return res.status(400).json({ message: "Email is required" });
    }

    const pool = await poolPromise;
    // Check if the email exists and the user is active
    const result = await pool
      .request()
      .input("email", sql.NVarChar, email)
      .query(`
        SELECT id, name, email, isActive
        FROM employees
        WHERE email = @email
      `);

    if (!result.recordset || result.recordset.length === 0) {
      await saveLog(req, "FORGOT_PASSWORD_FAILED", "Employee", {
        email,
        reason: "Email not found",
      });
      return res.status(404).json({ message: "Email not found" });
    }

    const { id, name, isActive } = result.recordset[0];
    if (!isActive) {
      await saveLog(req, "FORGOT_PASSWORD_FAILED", "Employee", {
        email,
        reason: "Account is inactive",
      });
      return res.status(403).json({ message: "Account is inactive. Please contact the administrator." });
    }

    // If only email is provided, generate and send OTP
    if (!otp && !newPassword && !confirmPassword) {
      const otp = generateOTP();
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes from now

      // Store OTP in the database
      await pool
        .request()
        .input("email", sql.NVarChar, email)
        .input("otp", sql.NVarChar, otp)
        .input("expiresAt", sql.DateTime, expiresAt)
        .query(`
          INSERT INTO otp_verifications (email, otp, expiresAt)
          VALUES (@email, @otp, @expiresAt)
        `);

      // Send OTP via email
      const subject = `Password Reset OTP for ${name}`;
      const description = `Dear ${name},\n\nYour OTP for password reset is: ${otp}\nThis OTP is valid for 5 minutes.\n\nRegards,\nPragyavani Solutions`;
      await sendEmailNotification(email, [], subject, description).catch((err) => {
        console.error("Email notification failed:", err);
      });

      await saveLog(req, "FORGOT_PASSWORD", "Employee", {
        email,
        otpSent: true,
      });
      return res.status(200).json({ message: "OTP sent to your email" });
    }

    // If OTP and passwords are provided, verify OTP and update password
    if (otp && newPassword && confirmPassword) {
      // Validate password fields
      if (typeof newPassword !== "string" || typeof confirmPassword !== "string") {
        await saveLog(req, "FORGOT_PASSWORD_FAILED", "Employee", {
          email,
          otp,
          reason: "Password fields must be strings",
        });
        return res.status(400).json({ message: "New password and confirm password must be strings" });
      }

      if (newPassword !== confirmPassword) {
        await saveLog(req, "FORGOT_PASSWORD_FAILED", "Employee", {
          email,
          otp,
          reason: "Passwords do not match",
        });
        return res.status(400).json({ message: "New password and confirm password do not match" });
      }

      if (newPassword.length < 6) {
        await saveLog(req, "FORGOT_PASSWORD_FAILED", "Employee", {
          email,
          otp,
          reason: "Password too short",
        });
        return res.status(400).json({ message: "New password must be at least 6 characters" });
      }

      // Verify OTP in otp_verifications table
      const otpResult = await pool
        .request()
        .input("email", sql.NVarChar, email)
        .input("otp", sql.NVarChar, otp)
        .query(`
          SELECT id, expiresAt, isUsed
          FROM otp_verifications
          WHERE email = @email AND otp = @otp
        `);

      if (!otpResult.recordset || otpResult.recordset.length === 0) {
        await saveLog(req, "FORGOT_PASSWORD_FAILED", "Employee", {
          email,
          otp,
          reason: "Invalid OTP",
        });
        return res.status(400).json({ message: "Invalid OTP" });
      }

      const { expiresAt, isUsed } = otpResult.recordset[0];
      if (isUsed) {
        await saveLog(req, "FORGOT_PASSWORD_FAILED", "Employee", {
          email,
          otp,
          reason: "OTP already used",
        });
        return res.status(400).json({ message: "OTP has already been used" });
      }

      if (new Date() > new Date(expiresAt)) {
        await saveLog(req, "FORGOT_PASSWORD_FAILED", "Employee", {
          email,
          otp,
          reason: "OTP expired",
        });
        return res.status(400).json({ message: "OTP has expired" });
      }

      // Update password in employees table
      await pool
        .request()
        .input("email", sql.NVarChar, email)
        .input("newPassword", sql.NVarChar, newPassword)
        .query(`
          UPDATE employees
          SET password = @newPassword
          WHERE email = @email
        `);

      // Mark OTP as used in otp_verifications table
      await pool
        .request()
        .input("email", sql.NVarChar, email)
        .input("otp", sql.NVarChar, otp)
        .query(`
          UPDATE otp_verifications
          SET isUsed = 1
          WHERE email = @email AND otp = @otp
        `);

      // Send email notification
      const subject = `Password Reset Successful for ${name}`;
      const description = `Dear ${name},\n\nYour password has been successfully reset.\nPlease use your new password to log in.\n\nRegards,\nPragyavani Solutions`;
      await sendEmailNotification(email, [], subject, description).catch((err) => {
        console.error("Email notification failed:", err);
      });

      await saveLog(req, "FORGOT_PASSWORD_SUCCESS", "Employee", {
        employeeId: id,
        email,
        passwordReset: true,
      });

      return res.status(200).json({ message: "Password reset successfully" });
    }

    // If OTP or passwords are missing
    return res.status(400).json({ message: "OTP, new password, and confirm password are required for password reset" });
  } catch (error) {
    await saveLog(req, "FORGOT_PASSWORD_FAILED", "Employee", {
      email: req.body.email || "unknown",
      otp: req.body.otp || "unknown",
      error: error.message,
    });
    console.error("Forgot Password Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
    });
    res.status(500).json({ message: "Failed to process forgot password request", error: error.message });
  }
});
// Verify OTP Endpoint
router.post("/verify-otp", async (req, res) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) {
      return res.status(400).json({ message: "Email and OTP are required" });
    }
    const pool = await poolPromise;
    // Check if OTP is valid and not expired
    const result = await pool
      .request()
      .input("email", sql.NVarChar, email)
      .input("otp", sql.NVarChar, otp)
      .query(`
        SELECT id, expiresAt, isUsed
        FROM otp_verifications
        WHERE email = @email AND otp = @otp
      `);
    if (!result.recordset || result.recordset.length === 0) {
      await saveLog(req, "VERIFY_OTP_FAILED", "Employee", {
        email,
        otp,
        reason: "Invalid OTP",
      });
      return res.status(400).json({ message: "Invalid OTP" });
    }
    const { expiresAt, isUsed } = result.recordset[0];
    if (isUsed) {
      await saveLog(req, "VERIFY_OTP_FAILED", "Employee", {
        email,
        otp,
        reason: "OTP already used",
      });
      return res.status(400).json({ message: "OTP has already been used" });
    }
    if (new Date() > new Date(expiresAt)) {
      await saveLog(req, "VERIFY_OTP_FAILED", "Employee", {
        email,
        otp,
        reason: "OTP expired",
      });
      return res.status(400).json({ message: "OTP has expired" });
    }
    await saveLog(req, "VERIFY_OTP", "Employee", {
      email,
      otp,
      verified: true,
    });
    res.status(200).json({ message: "OTP verified successfully" });
  } catch (error) {
    await saveLog(req, "VERIFY_OTP_FAILED", "Employee", {
      email: req.body.email,
      otp: req.body.otp,
      error: error.message,
    });
    console.error("Verify OTP Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
    });
    res.status(500).json({ message: "Failed to verify OTP", error: error.message });
  }
});
// Reset Password Endpoint
router.post("/reset-password", async (req, res) => {
  try {
    // Log the raw request body for debugging
    console.log("Reset Password Request Body:", req.body);
    // Check if request body is a valid object
    if (!req.body || typeof req.body !== "object") {
      await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
        email: "unknown",
        reason: "Invalid request body",
      });
      return res.status(400).json({ message: "Invalid request body" });
    }
    const { email, otp, newPassword, confirmPassword } = req.body;
    // Validate required fields
    if (!email) {
      await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
        email: email || "missing",
        otp,
        reason: "Email is required",
      });
      return res.status(400).json({ message: "Email is required" });
    }
    if (!otp) {
      await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
        email,
        otp: otp || "missing",
        reason: "OTP is required",
      });
      return res.status(400).json({ message: "OTP is required" });
    }
    if (!newPassword) {
      await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
        email,
        otp,
        reason: "New password is required",
      });
      return res.status(400).json({ message: "New password is required" });
    }
    if (!confirmPassword) {
      await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
        email,
        otp,
        reason: "Confirm password is required",
      });
      return res.status(400).json({ message: "Confirm password is required" });
    }
    // Additional validation for password fields
    if (typeof newPassword !== "string" || typeof confirmPassword !== "string") {
      await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
        email,
        otp,
        reason: "Password fields must be strings",
      });
      return res.status(400).json({ message: "New password and confirm password must be strings" });
    }
    if (newPassword !== confirmPassword) {
      await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
        email,
        otp,
        reason: "Passwords do not match",
      });
      return res.status(400).json({ message: "New password and confirm password do not match" });
    }
    if (newPassword.length < 6) {
      await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
        email,
        otp,
        reason: "Password too short",
      });
      return res.status(400).json({ message: "New password must be at least 6 characters" });
    }
    const pool = await poolPromise;
    // Verify OTP
    const otpResult = await pool
      .request()
      .input("email", sql.NVarChar, email)
      .input("otp", sql.NVarChar, otp)
      .query(`
        SELECT id, expiresAt, isUsed
        FROM otp_verifications
        WHERE email = @email AND otp = @otp
      `);
    if (!otpResult.recordset || otpResult.recordset.length === 0) {
      await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
        email,
        otp,
        reason: "Invalid OTP",
      });
      return res.status(400).json({ message: "Invalid OTP" });
    }
    const { expiresAt, isUsed } = otpResult.recordset[0];
    if (isUsed) {
      await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
        email,
        otp,
        reason: "OTP already used",
      });
      return res.status(400).json({ message: "OTP has already been used" });
    }
    if (new Date() > new Date(expiresAt)) {
      await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
        email,
        otp,
        reason: "OTP expired",
      });
      return res.status(400).json({ message: "OTP has expired" });
    }
    // Check if employee exists and is active
    const employeeResult = await pool
      .request()
      .input("email", sql.NVarChar, email)
      .query(`
        SELECT id, name, email, isActive
        FROM employees
        WHERE email = @email
      `);
    if (!employeeResult.recordset || employeeResult.recordset.length === 0) {
      await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
        email,
        reason: "Email not found",
      });
      return res.status(404).json({ message: "Employee not found" });
    }
    const { id, name, isActive } = employeeResult.recordset[0];
    if (!isActive) {
      await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
        email,
        reason: "Account is inactive",
      });
      return res.status(403).json({ message: "Account is inactive. Please contact the administrator." });
    }
    // Update password (plain text, no bcrypt)
    await pool
      .request()
      .input("email", sql.NVarChar, email)
      .input("newPassword", sql.NVarChar, newPassword)
      .query(`
        UPDATE employees
        SET password = @newPassword
        WHERE email = @email
      `);
    // Mark OTP as used
    await pool
      .request()
      .input("email", sql.NVarChar, email)
      .input("otp", sql.NVarChar, otp)
      .query(`
        UPDATE otp_verifications
        SET isUsed = 1
        WHERE email = @email AND otp = @otp
      `);
    // Send email notification
    const subject = `Password Reset Successful for ${name}`;
    const description = `Dear ${name},\n\nYour password has been successfully reset.\nPlease use your new password to log in.\n\nRegards,\nPragyavani Solutions`;
    await sendEmailNotification(email, [], subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });
    await saveLog(req, "RESET_PASSWORD", "Employee", {
      employeeId: id,
      email,
      passwordReset: true,
    });
    res.status(200).json({ message: "Password reset successfully" });
  } catch (error) {
    await saveLog(req, "RESET_PASSWORD_FAILED", "Employee", {
      email: req.body.email || "unknown",
      otp: req.body.otp || "unknown",
      error: error.message,
      requestBody: JSON.stringify(req.body),
    });
    console.error("Reset Password Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
    });
    res.status(500).json({ message: "Failed to reset password", error: error.message });
  }
});
// Add employee endpoint
// Add employee endpoint
router.post("/addemployee", verifyToken, async (req, res) => {
  try {
    const {
      name,
      email,
      mobileNumber,
      reportingManager,
      empId,
      internshipId,
      joiningDate,
      password,
      employeeType, // This is for the role (Administrator, Manager, etc.)
      jobTypes, // This is for the job type (full times, internship)
      department,
      jobTitle,
      accessAllowed,
      createdBy,
      isActive = 1, // Default value for isActive
    } = req.body;
    const userEmail = createdBy || req.user.email || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);
    
    // Validate required fields based on employee type
    if (!name || !email || !mobileNumber || !joiningDate || !password || !employeeType) {
      return res.status(400).json({ message: "Please fill all required fields including employee type" });
    }
    
    // Check for required ID based on job type
    if (jobTypes === 'full times' && !empId) {
      return res.status(400).json({ message: "Employee ID is required for full time employees" });
    }
    
    if (jobTypes === 'internship' && !internshipId) {
      return res.status(400).json({ message: "Internship ID is required for internship employees" });
    }
    
    if (jobTypes !== 'full times' && jobTypes !== 'internship' && !empId) {
      return res.status(400).json({ message: "Employee ID is required for this employee type" });
    }
    
    const validTypes = ["Administrator", "Manager", "Regular", "Contractor"];
    if (!validTypes.includes(employeeType)) {
      return res.status(400).json({
        message: "Invalid employee type. Must be one of: Administrator, Manager, Regular, Contractor",
      });
    }
    
    const validJobTypes = ["full times", "internship"];
    if (jobTypes && !validJobTypes.includes(jobTypes)) {
      return res.status(400).json({
        message: "Invalid job type. Must be one of: full times, internship",
      });
    }
    
    const finalAccessAllowed = email.toLowerCase() === "manoj@pragyavani.com" ? fullAccessPermissions : accessAllowed || {};
    const pool = await poolPromise;
    
    // Determine which ID to use based on job type
    let finalEmpId = null;
    let finalInternshipId = null;
    
    if (jobTypes === 'full times') {
      finalEmpId = empId;
    } else if (jobTypes === 'internship') {
      finalInternshipId = internshipId;
    } else {
      finalEmpId = empId;
    }
    
    const result = await pool
      .request()
      .input("name", sql.NVarChar, name)
      .input("email", sql.NVarChar, email)
      .input("mobileNumber", sql.NVarChar, mobileNumber)
      .input("reportingManager", sql.NVarChar, reportingManager || null)
      .input("empId", sql.NVarChar, finalEmpId)
      .input("internshipId", sql.NVarChar, finalInternshipId)
      .input("joiningDate", sql.Date, joiningDate)
      .input("password", sql.NVarChar, password)
      .input("employeeType", sql.NVarChar, employeeType)
      .input("department", sql.NVarChar, department || null)
      .input("jobTitle", sql.NVarChar, jobTitle || null)
      .input("accessAllowed", sql.NVarChar(sql.MAX), JSON.stringify(finalAccessAllowed))
      .input("isActive", sql.Bit, isActive)
      .query(`
        INSERT INTO employees (name, email, mobileNumber, reportingManager, empId, internshipId, joiningDate, password, employeeType, department, jobTitle, accessAllowed, isActive)
        OUTPUT INSERTED.id
        VALUES (@name, @email, @mobileNumber, @reportingManager, @empId, @internshipId, @joiningDate, @password, @employeeType, @department, @jobTitle, @accessAllowed, @isActive)
      `);
    
    if (!result.recordset || result.recordset.length === 0) {
      throw new Error("Failed to insert employee: No ID returned");
    }
    
    const employeeId = result.recordset[0].id;
    
    await saveLog(req, "CREATE_EMPLOYEE", "Employee", {
      employeeId,
      name,
      email,
      empId: finalEmpId,
      internshipId: finalInternshipId,
      employeeType,
      jobTypes,
      isActive,
    }).catch((err) => console.error("Save log failed:", err));
    
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail] : [];
    const subject = `New Employee Added: ${name} by ${createdByName}`;
    const description = `New Employee Added: ${name}\nEmail: ${email}\n${jobTypes === 'full times' ? 'Employee ID' : jobTypes === 'internship' ? 'Internship ID' : 'Employee ID'}: ${finalEmpId || finalInternshipId}\nJob Type: ${jobTypes}\nEmployee Type: ${employeeType}\nCreated By: ${createdByName || "N/A"}`;
    
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });
    
    res.status(201).json({
      message: "Employee added successfully",
      data: { 
        id: employeeId, 
        ...req.body, 
        empId: finalEmpId,
        internshipId: finalInternshipId,
        accessAllowed: finalAccessAllowed, 
        isActive 
      },
    });
  } catch (error) {
    await saveLog(req, "CREATE_EMPLOYEE_FAILED", "Employee", {
      name: req.body.name,
      email: req.body.email,
      empId: req.body.empId,
      internshipId: req.body.internshipId,
      employeeType: req.body.employeeType,
      jobTypes: req.body.jobTypes,
      isActive: req.body.isActive,
      error: error.message,
    }).catch((err) => console.error("Save log failed:", err));
    
    console.error("Add Employee Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
    });
    
    res.status(500).json({ message: "Failed to add employee", error: error.message });
  }
});

// Update employee endpoint
router.post("/updateEmployee", verifyToken, async (req, res) => {
  try {
    const {
      id,
      name,
      email,
      mobileNumber,
      reportingManager,
      empId,
      internshipId,
      joiningDate,
      password,
      employeeType,
      department,
      jobTitle,
      accessAllowed,
      createdBy,
      isActive,
    } = req.body;
    const userEmail = createdBy || req.user.email || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);
    
    if (!id || !name || !email || !mobileNumber || !joiningDate || !employeeType) {
      return res.status(400).json({ message: "Please fill all required fields including employee type" });
    }
    
    // Check for required ID based on employee type
    if (employeeType === 'full times' && !empId) {
      return res.status(400).json({ message: "Employee ID is required for full time employees" });
    }
    
    if (employeeType === 'internship' && !internshipId) {
      return res.status(400).json({ message: "Internship ID is required for internship employees" });
    }
    
    if (employeeType !== 'full times' && employeeType !== 'internship' && !empId) {
      return res.status(400).json({ message: "Employee ID is required for this employee type" });
    }
    
    const validTypes = ["Administrator", "Manager", "Regular", "Contractor", "full times", "internship"];
    if (!validTypes.includes(employeeType)) {
      return res.status(400).json({
        message: "Invalid employee type. Must be one of: Administrator, Manager, Regular, Contractor, full times, internship",
      });
    }
    
    const pool = await poolPromise;
    
    // Check if employee exists
    const checkEmployee = await pool
      .request()
      .input("id", sql.Int, id)
      .query("SELECT * FROM employees WHERE id = @id");
    
    if (!checkEmployee.recordset || checkEmployee.recordset.length === 0) {
      await saveLog(req, "UPDATE_EMPLOYEE", "Employee", {
        employeeId: id,
        found: false,
      }).catch((err) => console.error("Save log failed:", err));
      
      return res.status(404).json({ message: "Employee not found" });
    }
    
    // Check for duplicate email
    const checkEmail = await pool
      .request()
      .input("email", sql.NVarChar, email)
      .input("id", sql.Int, id)
      .query("SELECT * FROM employees WHERE email = @email AND id != @id");
    
    if (checkEmail.recordset && checkEmail.recordset.length > 0) {
      await saveLog(req, "UPDATE_EMPLOYEE", "Employee", {
        employeeId: id,
        email,
        reason: "Email already in use",
        found: true,
      }).catch((err) => console.error("Save log failed:", err));
      
      return res.status(400).json({ message: "Email is already in use by another employee" });
    }
    
    // Check for duplicate employee ID or internship ID based on employee type
    if (employeeType === 'full times' || employeeType !== 'internship') {
      const checkEmpId = await pool
        .request()
        .input("empId", sql.NVarChar, empId)
        .input("id", sql.Int, id)
        .query("SELECT * FROM employees WHERE empId = @empId AND id != @id");
      
      if (checkEmpId.recordset && checkEmpId.recordset.length > 0) {
        await saveLog(req, "UPDATE_EMPLOYEE", "Employee", {
          employeeId: id,
          empId,
          reason: "Employee ID already in use",
          found: true,
        }).catch((err) => console.error("Save log failed:", err));
        
        return res.status(400).json({ message: "Employee ID is already in use by another employee" });
      }
    }
    
    if (employeeType === 'internship') {
      const checkInternshipId = await pool
        .request()
        .input("internshipId", sql.NVarChar, internshipId)
        .input("id", sql.Int, id)
        .query("SELECT * FROM employees WHERE internshipId = @internshipId AND id != @id");
      
      if (checkInternshipId.recordset && checkInternshipId.recordset.length > 0) {
        await saveLog(req, "UPDATE_EMPLOYEE", "Employee", {
          employeeId: id,
          internshipId,
          reason: "Internship ID already in use",
          found: true,
        }).catch((err) => console.error("Save log failed:", err));
        
        return res.status(400).json({ message: "Internship ID is already in use by another employee" });
      }
    }
    
    const finalAccessAllowed = email.toLowerCase() === "manoj@pragyavani.com" ? fullAccessPermissions : accessAllowed || {};
    
    // Determine which ID to use based on employee type
    let finalEmpId = null;
    let finalInternshipId = null;
    
    if (employeeType === 'full times') {
      finalEmpId = empId;
    } else if (employeeType === 'internship') {
      finalInternshipId = internshipId;
    } else {
      finalEmpId = empId;
    }
    
    // Build dynamic SQL query to update only provided fields
    let updateFields = [];
    let queryParams = {
      id: { value: id, type: sql.Int },
    };
    
    if (name) {
      updateFields.push("name = @name");
      queryParams.name = { value: name, type: sql.NVarChar };
    }
    
    if (email) {
      updateFields.push("email = @email");
      queryParams.email = { value: email, type: sql.NVarChar };
    }
    
    if (mobileNumber) {
      updateFields.push("mobileNumber = @mobileNumber");
      queryParams.mobileNumber = { value: mobileNumber, type: sql.NVarChar };
    }
    
    if (reportingManager !== undefined) {
      updateFields.push("reportingManager = @reportingManager");
      queryParams.reportingManager = { value: reportingManager || null, type: sql.NVarChar };
    }
    
    if (empId !== undefined) {
      updateFields.push("empId = @empId");
      queryParams.empId = { value: finalEmpId, type: sql.NVarChar };
    }
    
    if (internshipId !== undefined) {
      updateFields.push("internshipId = @internshipId");
      queryParams.internshipId = { value: finalInternshipId, type: sql.NVarChar };
    }
    
    if (joiningDate) {
      updateFields.push("joiningDate = @joiningDate");
      queryParams.joiningDate = { value: joiningDate, type: sql.Date };
    }
    
    if (password) {
      updateFields.push("password = @password");
      queryParams.password = { value: password, type: sql.NVarChar };
    }
    
    if (employeeType) {
      updateFields.push("employeeType = @employeeType");
      queryParams.employeeType = { value: employeeType, type: sql.NVarChar };
    }
    
    if (department !== undefined) {
      updateFields.push("department = @department");
      queryParams.department = { value: department || null, type: sql.NVarChar };
    }
    
    if (jobTitle !== undefined) {
      updateFields.push("jobTitle = @jobTitle");
      queryParams.jobTitle = { value: jobTitle || null, type: sql.NVarChar };
    }
    
    if (finalAccessAllowed) {
      updateFields.push("accessAllowed = @accessAllowed");
      queryParams.accessAllowed = { value: JSON.stringify(finalAccessAllowed), type: sql.NVarChar(sql.MAX) };
    }
    
    if (isActive !== undefined) {
      updateFields.push("isActive = @isActive");
      queryParams.isActive = { value: isActive, type: sql.Bit };
    }
    
    if (updateFields.length === 0) {
      return res.status(400).json({ message: "No fields provided to update" });
    }
    
    const updateQuery = `
      UPDATE employees
      SET ${updateFields.join(", ")}
      WHERE id = @id
    `;
    
    const request = pool.request();
    for (const [key, param] of Object.entries(queryParams)) {
      request.input(key, param.type, param.value);
    }
    
    await request.query(updateQuery);
    
    await saveLog(req, "UPDATE_EMPLOYEE", "Employee", {
      employeeId: id,
      name,
      email,
      empId: finalEmpId,
      internshipId: finalInternshipId,
      employeeType,
      isActive,
      found: true,
    }).catch((err) => console.error("Save log failed:", err));
    
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail] : [];
    const subject = `Employee Updated: ${name} by ${createdByName}`;
    const description = `Employee Updated: ${name}\nEmail: ${email}\n${employeeType === 'full times' ? 'Employee ID' : employeeType === 'internship' ? 'Internship ID' : 'Employee ID'}: ${finalEmpId || finalInternshipId}\nEmployee Type: ${employeeType}\nUpdated By: ${createdByName || "N/A"}`;
    
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });
    
    res.status(200).json({
      message: "Employee updated successfully",
      data: { 
        id, 
        name, 
        email, 
        mobileNumber, 
        reportingManager, 
        empId: finalEmpId,
        internshipId: finalInternshipId,
        joiningDate, 
        employeeType, 
        department, 
        jobTitle, 
        accessAllowed: finalAccessAllowed, 
        isActive 
      },
    });
  } catch (error) {
    await saveLog(req, "UPDATE_EMPLOYEE_FAILED", "Employee", {
      employeeId: req.body.id,
      name: req.body.name,
      email: req.body.email,
      empId: req.body.empId,
      internshipId: req.body.internshipId,
      employeeType: req.body.employeeType,
      isActive: req.body.isActive,
      error: error.message,
    }).catch((err) => console.error("Save log failed:", err));
    
    console.error("Update Employee Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
    });
    
    res.status(500).json({ message: "Failed to update employee", error: error.message });
  }
});

// Get all employees

// Login endpoint
router.post("/login", async (req, res) => {
  try {
    const { email, password, phone, EmailId } = req.body;
    console.log("Login attempt:", { email, phone, EmailId, timestamp: new Date().toISOString() });
    if (!email && !phone && !EmailId && !password) {
      return res.status(400).json({ message: "Email and password, phone and password, or email ID and password are required" });
    }
    let user = null;
    // Check employees table
    if (email && password) {
      try {
        const pool = await poolPromise;
        console.log("Querying employees table for:", email);
        const result = await pool
          .request()
          .input("email", sql.NVarChar, email)
          .input("password", sql.NVarChar, password)
          .query(`
            SELECT id, name, email, empId, joiningDate, reportingManager, mobileNumber, employeeType, department, jobTitle, accessAllowed, isActive
            FROM employees
            WHERE email = @email AND password = @password AND isActive = 1
          `);
        if (!result.recordset) {
          throw new Error("Invalid query response for employees");
        }
        if (result.recordset.length > 0) {
          user = {
            ...result.recordset[0],
            accessAllowed: email.toLowerCase() === "manoj@pragyavani.com"
              ? fullAccessPermissions
              : result.recordset[0].accessAllowed ? JSON.parse(result.recordset[0].accessAllowed) : {},
            role: "employee",
          };
        }
      } catch (err) {
        console.error("Employee login query error:", {
          message: err.message,
          stack: err.stack,
          email,
        });
      }
    }
    // Check customers table
    if (!user && EmailId && password) {
      try {
        const customerPool = await customerPoolPromise;
        console.log("Querying customers table for:", EmailId);
        const result = await customerPool
          .request()
          .input("EmailId", sql.NVarChar, EmailId)
          .input("password", sql.NVarChar, password)
          .query(`
            SELECT CustomerID AS id, CustomerName AS name, EmailId AS email, CustomerAddress, POCName, ContactNumber, GSTNumber, FormattedCustomerId, CreatedBy, CreatedAt, IsActive
            FROM customers
            WHERE LOWER(EmailId) = LOWER(@EmailId) AND CustomerLoginPassword = @password AND IsActive = 1
          `);
        console.log("Customer query result:", {
          recordset: result.recordset,
          rowCount: result.recordset ? result.recordset.length : 0,
        });
        if (!result.recordset) {
          throw new Error("Invalid query response for customers");
        }
        if (result.recordset.length > 0) {
          user = {
            ...result.recordset[0],
            accessAllowed: customerAccessPermissions,
            role: "customer",
          };
        } else {
          console.log("No customer found for:", { EmailId });
        }
      } catch (err) {
        console.error("Customer login query error:", {
          message: err.message,
          stack: err.stack,
          EmailId,
        });
      }
    }
    // Check vendors table
    if (!user && phone && password) {
      try {
        const vendorPool = await vendorPoolPromise;
        console.log("Querying vendors table for:", phone);
        const result = await vendorPool
          .request()
          .input("phone", sql.NVarChar, phone)
          .input("password", sql.NVarChar, password)
          .query(`
            SELECT id, VendorCode, VendorName AS name, VendorAddress, PinCode, PocName, PocContact AS phone, GstNumber, ServiceType, AccountNo, IfscCode, AccountHolderName, BankName, CreatedBy, EmailId AS email
            FROM vendors
            WHERE PocContact = @phone AND Password = @password
          `);
        if (!result.recordset) {
          throw new Error("Invalid query response for vendors");
        }
        if (result.recordset.length > 0) {
          user = {
            ...result.recordset[0],
            accessAllowed: vendorAccessPermissions,
            role: "vendor",
          };
        }
      } catch (err) {
        console.error("Vendor login query error:", {
          message: err.message,
          stack: err.stack,
          phone,
        });
      }
    }
    if (!user) {
      await saveLog(req, "LOGIN_FAILED", "User", {
        email: email || null,
        phone: phone || null,
        EmailId: EmailId || null,
        reason: "Invalid credentials",
        success: false,
      }).catch((err) => console.error("Save log failed:", err));
      return res.status(401).json({ message: "Invalid credentials" });
    }
    // Generate JWT
    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        phone: user.phone,
        role: user.role,
        accessAllowed: user.accessAllowed,
      },
      process.env.JWT_SECRET,
      { expiresIn: "1d" } // Token expires in 1 day
    );
    await saveLog(req, `${user.role.toUpperCase()}_LOGIN`, user.role.charAt(0).toUpperCase() + user.role.slice(1), {
      email: user.email,
      phone: user.phone,
      id: user.id,
      role: user.role,
      success: true,
    }).catch((err) => console.error("Save log failed:", err));
    return res.status(200).json({
      message: `${user.role.charAt(0).toUpperCase() + user.role.slice(1)} login successful`,
      data: {
        token,
        ...user,
      },
    });
  } catch (error) {
    console.error("Login Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
      timestamp: new Date().toISOString(),
    });
    await saveLog(req, "LOGIN_FAILED", "User", {
      email: req.body.email || null,
      phone: req.body.phone || null,
      EmailId: req.body.EmailId || null,
      error: error.message,
      success: false,
    }).catch((err) => console.error("Save log failed:", err));
    res.status(500).json({
      message: "Login failed",
      error: error.message || "Internal server error",
    });
  }
});
// Get all employees
router.get("/getAll", verifyToken, async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query(`
      SELECT id, name, email, mobileNumber, reportingManager, empId, joiningDate, employeeType, department, jobTitle, accessAllowed, createdAt, isActive
      FROM employees
    `);
    if (!result.recordset) {
      throw new Error("Invalid query response for getAll employees");
    }
    const employees = result.recordset.map((emp) => ({
      ...emp,
      accessAllowed: emp.accessAllowed ? JSON.parse(emp.accessAllowed) : {},
    }));
    await saveLog(req, "FETCH_ALL_EMPLOYEES", "Employee", {
      recordCount: employees.length,
    }).catch((err) => console.error("Save log failed:", err));
    res.status(200).json({
      message: "Employees fetched successfully",
      data: employees,
    });
  } catch (error) {
    await saveLog(req, "FETCH_ALL_EMPLOYEES_FAILED", "Employee", {
      error: error.message,
    }).catch((err) => console.error("Save log failed:", err));
    console.error("Get Employees Error:", {
      message: error.message,
      stack: error.stack,
    });
    res.status(500).json({ message: "Failed to fetch employees", error: error.message });
  }
});
// Update employee endpoint
router.post("/updateEmployee", verifyToken, async (req, res) => {
  try {
    const {
      id,
      name,
      email,
      mobileNumber,
      reportingManager,
      empId,
      joiningDate,
      password,
      employeeType,
      department,
      jobTitle,
      accessAllowed,
      createdBy,
      isActive,
    } = req.body;
    const userEmail = createdBy || req.user.email || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);
    if (!id || !name || !email || !mobileNumber || !empId || !joiningDate || !employeeType) {
      return res.status(400).json({ message: "Please fill all required fields including employee type" });
    }
    const validTypes = ["Administrator", "Manager", "Regular", "Contractor"];
    if (!validTypes.includes(employeeType)) {
      return res.status(400).json({
        message: "Invalid employee type. Must be one of: Administrator, Manager, Regular, Contractor",
      });
    }
    const pool = await poolPromise;
    // Check if employee exists
    const checkEmployee = await pool
      .request()
      .input("id", sql.Int, id)
      .query("SELECT * FROM employees WHERE id = @id");
    if (!checkEmployee.recordset || checkEmployee.recordset.length === 0) {
      await saveLog(req, "UPDATE_EMPLOYEE", "Employee", {
        employeeId: id,
        found: false,
      }).catch((err) => console.error("Save log failed:", err));
      return res.status(404).json({ message: "Employee not found" });
    }
    // Check for duplicate email
    const checkEmail = await pool
      .request()
      .input("email", sql.NVarChar, email)
      .input("id", sql.Int, id)
      .query("SELECT * FROM employees WHERE email = @email AND id != @id");
    if (checkEmail.recordset && checkEmail.recordset.length > 0) {
      await saveLog(req, "UPDATE_EMPLOYEE", "Employee", {
        employeeId: id,
        email,
        reason: "Email already in use",
        found: true,
      }).catch((err) => console.error("Save log failed:", err));
      return res.status(400).json({ message: "Email is already in use by another employee" });
    }
    // Check for duplicate employee ID
    const checkEmpId = await pool
      .request()
      .input("empId", sql.NVarChar, empId)
      .input("id", sql.Int, id)
      .query("SELECT * FROM employees WHERE empId = @empId AND id != @id");
    if (checkEmpId.recordset && checkEmpId.recordset.length > 0) {
      await saveLog(req, "UPDATE_EMPLOYEE", "Employee", {
        employeeId: id,
        empId,
        reason: "Employee ID already in use",
        found: true,
      }).catch((err) => console.error("Save log failed:", err));
      return res.status(400).json({ message: "Employee ID is already in use by another employee" });
    }
    const finalAccessAllowed = email.toLowerCase() === "manoj@pragyavani.com" ? fullAccessPermissions : accessAllowed || {};
    // Build dynamic SQL query to update only provided fields
    let updateFields = [];
    let queryParams = {
      id: { value: id, type: sql.Int },
    };
    if (name) {
      updateFields.push("name = @name");
      queryParams.name = { value: name, type: sql.NVarChar };
    }
    if (email) {
      updateFields.push("email = @email");
      queryParams.email = { value: email, type: sql.NVarChar };
    }
    if (mobileNumber) {
      updateFields.push("mobileNumber = @mobileNumber");
      queryParams.mobileNumber = { value: mobileNumber, type: sql.NVarChar };
    }
    if (reportingManager !== undefined) {
      updateFields.push("reportingManager = @reportingManager");
      queryParams.reportingManager = { value: reportingManager || null, type: sql.NVarChar };
    }
    if (empId) {
      updateFields.push("empId = @empId");
      queryParams.empId = { value: empId, type: sql.NVarChar };
    }
    if (joiningDate) {
      updateFields.push("joiningDate = @joiningDate");
      queryParams.joiningDate = { value: joiningDate, type: sql.Date };
    }
    if (password) {
      updateFields.push("password = @password");
      queryParams.password = { value: password, type: sql.NVarChar };
    }
    if (employeeType) {
      updateFields.push("employeeType = @employeeType");
      queryParams.employeeType = { value: employeeType, type: sql.NVarChar };
    }
    if (department !== undefined) {
      updateFields.push("department = @department");
      queryParams.department = { value: department || null, type: sql.NVarChar };
    }
    if (jobTitle !== undefined) {
      updateFields.push("jobTitle = @jobTitle");
      queryParams.jobTitle = { value: jobTitle || null, type: sql.NVarChar };
    }
    if (finalAccessAllowed) {
      updateFields.push("accessAllowed = @accessAllowed");
      queryParams.accessAllowed = { value: JSON.stringify(finalAccessAllowed), type: sql.NVarChar(sql.MAX) };
    }
    if (isActive !== undefined) {
      updateFields.push("isActive = @isActive");
      queryParams.isActive = { value: isActive, type: sql.Bit };
    }
    if (updateFields.length === 0) {
      return res.status(400).json({ message: "No fields provided to update" });
    }
    const updateQuery = `
      UPDATE employees
      SET ${updateFields.join(", ")}
      WHERE id = @id
    `;
    const request = pool.request();
    for (const [key, param] of Object.entries(queryParams)) {
      request.input(key, param.type, param.value);
    }
    await request.query(updateQuery);
    await saveLog(req, "UPDATE_EMPLOYEE", "Employee", {
      employeeId: id,
      name,
      email,
      empId,
      employeeType,
      isActive,
      found: true,
    }).catch((err) => console.error("Save log failed:", err));
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail] : [];
    const subject = `Employee Updated: ${name} by ${createdByName}`;
    const description = `Employee Updated: ${name}\nEmail: ${email}\nEmployee ID: ${empId}\nCreated By: ${createdByName || "N/A"}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });
    res.status(200).json({
      message: "Employee updated successfully",
      data: { id, name, email, mobileNumber, reportingManager, empId, joiningDate, employeeType, department, jobTitle, accessAllowed: finalAccessAllowed, isActive },
    });
  } catch (error) {
    await saveLog(req, "UPDATE_EMPLOYEE_FAILED", "Employee", {
      employeeId: req.body.id,
      name: req.body.name,
      email: req.body.email,
      empId: req.body.empId,
      employeeType: req.body.employeeType,
      isActive: req.body.isActive,
      error: error.message,
    }).catch((err) => console.error("Save log failed:", err));
    console.error("Update Employee Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
    });
    res.status(500).json({ message: "Failed to update employee", error: error.message });
  }
});
// Delete employee endpoint
router.post("/deleteEmployee", verifyToken, async (req, res) => {
  try {
    const { id, createdBy } = req.body;
    if (!id) {
      return res.status(400).json({ message: "Employee ID is required" });
    }
    const userEmail = createdBy || req.user.email || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);
    const pool = await poolPromise;
    const checkEmployee = await pool
      .request()
      .input("id", sql.Int, id)
      .query("SELECT name, email, empId, isActive FROM employees WHERE id = @id");
    if (!checkEmployee.recordset || checkEmployee.recordset.length === 0) {
      await saveLog(req, "DELETE_EMPLOYEE", "Employee", {
        employeeId: id,
        found: false,
      }).catch((err) => console.error("Save log failed:", err));
      return res.status(404).json({ message: "Employee not found" });
    }
    const { name, email, empId, isActive } = checkEmployee.recordset[0];
    await pool
      .request()
      .input("id", sql.Int, id)
      .query("DELETE FROM employees WHERE id = @id");
    await saveLog(req, "DELETE_EMPLOYEE", "Employee", {
      employeeId: id,
      name,
      email,
      empId,
      isActive,
      found: true,
    }).catch((err) => console.error("Save log failed:", err));
    const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
    const to = reportingManagerEmail || userEmail;
    const cc = reportingManagerEmail ? [userEmail] : [];
    const subject = `Employee Deleted: ${name} by ${createdByName}`;
    const description = `Employee Deleted: ${name}\nEmail: ${email}\nEmployee ID: ${empId}\nDeleted By: ${createdByName || "N/A"}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });
    res.status(200).json({ message: "Employee deleted successfully" });
  } catch (error) {
    await saveLog(req, "DELETE_EMPLOYEE_FAILED", "Employee", {
      employeeId: req.body.id,
      error: error.message,
    }).catch((err) => console.error("Save log failed:", err));
    console.error("Delete Employee Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
    });
    res.status(500).json({ message: "Failed to delete employee", error: error.message });
  }
});
// Update password endpoint
router.post("/update-password", verifyToken, async (req, res) => {
  try {
    const { email, currentPassword, newPassword, confirmPassword } = req.body;
    const createdByName = getCreatedByName(email);
    if (!email || email === "unknown@pragyavani.com") {
      return res.status(400).json({ message: "User email not found in payload" });
    }
    if (!currentPassword || !newPassword || !confirmPassword) {
      return res.status(400).json({ message: "Current password, new password, and confirm password are required" });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ message: "New password and confirm password do not match" });
    }
    const pool = await poolPromise;
    // Check if employee exists and verify current password
    const checkEmployee = await pool
      .request()
      .input("email", sql.NVarChar, email)
      .input("currentPassword", sql.NVarChar, currentPassword)
      .query("SELECT id, name, email, password, isActive FROM employees WHERE email = @email");
    if (!checkEmployee.recordset || checkEmployee.recordset.length === 0) {
      await saveLog(req, "UPDATE_PASSWORD", "Employee", {
        email: email,
        found: false,
      }).catch((err) => console.error("Save log failed:", err));
      return res.status(404).json({ message: "Employee not found" });
    }
    const { id, name, password, isActive } = checkEmployee.recordset[0];
    // Verify current password
    if (password !== currentPassword) {
      await saveLog(req, "UPDATE_PASSWORD", "Employee", {
        email: email,
        found: true,
        reason: "Current password incorrect",
      }).catch((err) => console.error("Save log failed:", err));
      return res.status(401).json({ message: "Current password is incorrect" });
    }
    await pool
      .request()
      .input("email", sql.NVarChar, email)
      .input("newPassword", sql.NVarChar, newPassword)
      .query(`
        UPDATE employees
        SET password = @newPassword
        WHERE email = @email
      `);
    await saveLog(req, "UPDATE_PASSWORD", "Employee", {
      employeeId: id,
      name,
      email: email,
      isActive,
      found: true,
    }).catch((err) => console.error("Save log failed:", err));
    const reportingManagerEmail = await getReportingManagerEmail(email, pool);
    const to = reportingManagerEmail || email;
    const cc = reportingManagerEmail ? [email] : [];
    const subject = `Password Updated for Employee: ${name} by ${createdByName}`;
    const description = `Password Updated for Employee: ${name}\nEmail: ${email}\nUpdated By: ${createdByName || "N/A"}`;
    await sendEmailNotification(to, cc, subject, description).catch((err) => {
      console.error("Email notification failed:", err);
    });
    res.status(200).json({
      message: "Password updated successfully",
      data: { id, email: email, isActive },
    });
  } catch (error) {
    await saveLog(req, "UPDATE_PASSWORD_FAILED", "Employee", {
      email: req.body.email || "unknown@pragyavani.com",
      error: error.message,
    }).catch((err) => console.error("Save log failed:", err));
    console.error("Update Password Error:", {
      message: error.message,
      stack: error.stack,
      requestBody: req.body,
    });
    res.status(500).json({ message: "Failed to update password", error: error.message });
  }
});
module.exports = router;