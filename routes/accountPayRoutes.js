const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/AccountPay");
const router = express.Router();
const { sendEmailNotification, getReportingManagerEmail, getCreatedByName } = require("../email/emailService");
const multer = require("multer");
const path = require("path");
const { saveLog } = require("../utils/logs");
const poolPromiseRaiseRequest = require("../models/RaiseRequest"); // Import RaiseRequest model

// Configure multer for file uploads - changed to support multiple files
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, "Uploads/");
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  },
});

const upload = multer({
  storage: storage,
  fileFilter: (req, file, cb) => {
    const filetypes = /jpeg|jpg|png|pdf/;
    const extname = filetypes.test(path.extname(file.originalname).toLowerCase());
    const mimetype = filetypes.test(file.mimetype);
    if (extname && mimetype) {
      return cb(null, true);
    } else {
      cb(new Error("Only .jpeg, .jpg, .png, and .pdf files are allowed!"));
    }
  },
});

// Add payment request
router.post("/requesttopay", upload.array("documents", 5), async (req, res) => { // Changed from upload.single to upload.array
  try {
    const { projectId, purpose, payToName, account, ifsc, approvedAmount, approvalBy, type, raiseRequestId, raiseRequestType } = req.body;
    const userEmail = req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    // Debug logging for raiseRequestId
    console.log("🔍 Received raiseRequestId:", raiseRequestId, "Type:", typeof raiseRequestId);
    console.log("🔍 Received raiseRequestType:", raiseRequestType);
    console.log("🔍 Full req.body:", JSON.stringify(req.body));

    // Process multiple uploaded files
    const documentPaths = req.files ? req.files.map(file => `/Uploads/${file.filename}`) : [];
    const documentPathsJson = JSON.stringify(documentPaths); // Convert to JSON for storage

    // Validate only approvedAmount
    const parsedAmount = parseFloat(approvedAmount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ message: "Invalid approved amount" });
    }

    const pool = await poolPromise;

    // Check for duplicate payment if raiseRequestId is provided
    if (raiseRequestId) {
      const duplicateCheck = await pool
        .request()
        .input("raiseRequestId", sql.Int, parseInt(raiseRequestId))
        .input("raiseRequestType", sql.NVarChar, raiseRequestType || type || "Miscellaneous")
        .query(`
          SELECT id FROM account_payments 
          WHERE raiseRequestId = @raiseRequestId 
          AND raiseRequestType = @raiseRequestType 
          AND isActive = 1
        `);

      if (duplicateCheck.recordset.length > 0) {
        return res.status(400).json({
          message: "Payment already exists for this raise request",
          existingPaymentId: duplicateCheck.recordset[0].id
        });
      }
    }

    const result = await pool
      .request()
      .input("documentPaths", sql.NVarChar, documentPathsJson) // Changed from documentPath to documentPaths
      .input("projectId", sql.NVarChar, projectId || null)
      .input("purpose", sql.NVarChar, purpose || null)
      .input("payToName", sql.NVarChar, payToName || null)
      .input("account", sql.NVarChar, account || null)
      .input("ifsc", sql.NVarChar, ifsc || null)
      .input("approvedAmount", sql.Decimal(18, 2), parsedAmount)
      .input("approvalBy", sql.NVarChar, approvalBy || null)
      .input("createdBy", sql.NVarChar, userEmail)
      .input("type", sql.NVarChar, type || "Miscellaneous")
      .input("status", sql.NVarChar, "Payment Done")
      .input("raiseRequestId", sql.Int, raiseRequestId ? parseInt(raiseRequestId) : null)
      .input("raiseRequestType", sql.NVarChar, raiseRequestType || type || null)
      .query(`
        INSERT INTO account_payments (documentPaths, projectId, purpose, payToName, account, ifsc, approvedAmount, approvalBy, createdBy, type, status, raiseRequestId, raiseRequestType)
        OUTPUT INSERTED.id
        VALUES (@documentPaths, @projectId, @purpose, @payToName, @account, @ifsc, @approvedAmount, @approvalBy, @createdBy, @type, @status, @raiseRequestId, @raiseRequestType)
      `);

    const paymentId = result.recordset[0].id;

    // Log the create action
    await saveLog(req, "CREATE_PAYMENT_REQUEST", "AccountPay", {
      paymentId,
      projectId,
      purpose,
      payToName,
      amount: parsedAmount,
      type,
      raiseRequestId,
      documentCount: documentPaths.length,
    });

    // Update status in miscellaneous_requests or project_requests by ID if raiseRequestId is provided
    const poolRaiseRequest = await poolPromiseRaiseRequest;
    if (raiseRequestId) {
      const reqType = raiseRequestType || type;
      if (reqType === "Miscellaneous") {
        await poolRaiseRequest
          .request()
          .input("id", sql.Int, parseInt(raiseRequestId))
          .input("status", sql.NVarChar, "Payment Done")
          .query(`
            UPDATE miscellaneous_requests
            SET status = @status
            WHERE id = @id
          `);
      } else if (reqType === "Project") {
        await poolRaiseRequest
          .request()
          .input("id", sql.Int, parseInt(raiseRequestId))
          .input("status", sql.NVarChar, "Payment Done")
          .query(`
            UPDATE project_requests
            SET status = @status
            WHERE id = @id
          `);
      }
    } else {
      // No raiseRequestId provided - log warning but don't update any status by projectId/purpose
      // This prevents accidentally marking multiple raise requests as "Payment Done"
      console.log("⚠️ Warning: No raiseRequestId provided. Raise request status will not be automatically updated.");
    }

    // Create document links for email
    const documentLinks = documentPaths.map((path, index) => {
      const filename = path.split('/').pop();
      return `<a href="http://localhost:8005${path}">Document ${index + 1}</a>`;
    }).join('<br>');

    // Hierarchical email notification for "Payment Done" status
    const paymentRequest = {
      id: paymentId,
      type: type || "Miscellaneous",
      projectId: projectId || "N/A",
      purpose: purpose || "N/A",
      payToName: payToName || "N/A",
      account: account || "N/A",
      ifsc: ifsc || "N/A",
      approvedAmount: parsedAmount,
      approvalBy: approvalBy || "N/A",
      createdBy: userEmail,
      status: "Payment Done",
      documentPaths: documentPaths,
    };

    // Fetch employee data to determine hierarchy
    const employeeResult = await pool.request().query("SELECT email, name, reportingManager FROM employees");
    const employeeData = employeeResult.recordset || [];

    // Determine recipients based on hierarchy
    let to, cc;
    if (userEmail && userEmail !== "manoj@pragyavani.com") {
      const loggedInEmployee = employeeData.find(emp => emp.email === userEmail);
      const loggedInEmployeeName = loggedInEmployee ? loggedInEmployee.name : "";
      console.log("Logged-in Employee:", loggedInEmployeeName, "Email:", userEmail);

      // Get reporting manager's email
      const reportingManagerEmail = await getReportingManagerEmail(userEmail, pool);
      to = reportingManagerEmail || userEmail; // Fallback to userEmail if no manager
      cc = reportingManagerEmail
        ? [userEmail, "pragya@pragyavani.com", "manoj@pragyavani.com"].filter((email, index, self) => email && self.indexOf(email) === index)
        : ["pragya@pragyavani.com", "manoj@pragyavani.com"];
      console.log("Email recipients - To:", to, "CC:", cc);
    } else {
      // If user is manoj@pragyavani.com, send to fixed recipients
      to = userEmail;
      cc = ["pragya@pragyavani.com"];
      console.log("Email recipients for manoj@pragyavani.com - To:", to, "CC:", cc);
    }

    // First email: To reporting manager (or creator) with creator and fixed recipients in CC
    const subject = `New Payment Request: ${paymentRequest.projectId !== "N/A" ? "PID - " + paymentRequest.projectId : paymentRequest.purpose} - Amount ${paymentRequest.approvedAmount}`;
    const description = `
      Request ID: ${paymentRequest.id}
      Type: ${paymentRequest.type}
      PID: ${paymentRequest.projectId}
      Purpose: ${paymentRequest.purpose}
      Pay To: ${paymentRequest.payToName}
      Account: ${paymentRequest.account}
      IFSC: ${paymentRequest.ifsc}
      Approved Amount: ${paymentRequest.approvedAmount}
      Approval By: ${getCreatedByName(paymentRequest.approvalBy)}
      Created By: ${createdByName}
      Status: ${paymentRequest.status}
      Documents: ${documentLinks || "No documents uploaded"}
      <br>
      <div style="text-align:center;"><a href="https://admin.pragyacode.com/account" style="display:inline-block;padding:10px 20px;background-color:#4CAF50;color:white;text-decoration:none;border-radius:5px;">View Payment</a></div>
    `;
    await sendEmailNotification(to, cc, subject, description);

    // Second email: To account@pragyavani.com with specific CC recipients
    const approvalTo = "account@pragyavani.com";
    const approvalCC = ["manoj@pragyavani.com", "pragya@pragyavani.com", userEmail].filter(Boolean);
    const approvalSubject = `Payment Request Created: ${paymentRequest.projectId !== "N/A" ? "PID - " + paymentRequest.projectId : paymentRequest.purpose} by ${createdByName} - Amount ${paymentRequest.approvedAmount}`;
    const approvalDescription = `
      Request ID: ${paymentRequest.id}
      Type: ${paymentRequest.type}
      PID: ${paymentRequest.projectId}
      Purpose: ${paymentRequest.purpose}
      Pay To: ${paymentRequest.payToName}
      Account: ${paymentRequest.account}
      IFSC: ${paymentRequest.ifsc}
      Approved Amount: ${paymentRequest.approvedAmount}
      Approval By: ${getCreatedByName(paymentRequest.approvalBy)}
      Created By: ${createdByName}
      Status: ${paymentRequest.status}
      Documents: ${documentLinks || "No documents uploaded"}
      <br>
      <div style="text-align:center;"><a href="https://admin.pragyacode.com/account" style="display:inline-block;padding:10px 20px;background-color:#4CAF50;color:white;text-decoration:none;border-radius:5px;">View Payment</a></div>
    `;
    await sendEmailNotification(approvalTo, [], approvalSubject, approvalDescription, approvalCC);

    res.status(201).json({
      message: "Payment request added successfully",
      data: { id: paymentId, createdBy: createdByName, ...req.body, documentPaths }, // Return documentPaths array
    });
  } catch (error) {
    // Log the failed create action
    await saveLog(req, "CREATE_PAYMENT_REQUEST_FAILED", "AccountPay", {
      projectId: req.body.projectId,
      purpose: req.body.purpose,
      payToName: req.body.payToName,
      amount: req.body.approvedAmount,
      error: error.message,
    });
    console.error("Add Payment Request Error:", error);
    res.status(500).json({ message: "Failed to add payment request", error: error.message });
  }
});

// Get all payment requests
router.get("/requesttopay", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query("SELECT * FROM account_payments WHERE isActive = 1");
    const data = result.recordset || [];

    // Parse documentPaths for each request
    const requests = data.map(request => {
      if (request.documentPaths && typeof request.documentPaths === 'string') {
        try {
          request.documentPaths = JSON.parse(request.documentPaths);
        } catch (e) {
          // If parsing fails, keep as is or convert to array with single value
          request.documentPaths = [request.documentPaths];
        }
      }
      return request;
    });

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_PAYMENT_REQUESTS", "AccountPay", {
      recordCount: requests.length,
    });

    res.status(200).json({ data: requests });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ALL_PAYMENT_REQUESTS_FAILED", "AccountPay", {
      error: error.message,
    });
    console.error("Get All Payment Requests Error:", error);
    res.status(500).json({ message: "Failed to fetch payment requests", error: error.message });
  }
});

// Get payment request by ID
router.get("/requesttopay/:id", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("SELECT * FROM account_payments WHERE id = @id AND isActive = 1");

    if (result.recordset.length === 0) {
      await saveLog(req, "FETCH_PAYMENT_REQUEST_BY_ID", "AccountPay", {
        id: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Payment request not found" });
    }

    let requestData = result.recordset[0];

    // Parse documentPaths if it's a JSON string
    if (requestData.documentPaths && typeof requestData.documentPaths === 'string') {
      try {
        requestData.documentPaths = JSON.parse(requestData.documentPaths);
      } catch (e) {
        // If parsing fails, keep as is or convert to array with single value
        requestData.documentPaths = [requestData.documentPaths];
      }
    }

    // Log the fetch by ID action
    await saveLog(req, "FETCH_PAYMENT_REQUEST_BY_ID", "AccountPay", {
      id: req.params.id,
      found: true,
    });

    res.status(200).json({ data: requestData });
  } catch (error) {
    // Log the failed fetch by ID action
    await saveLog(req, "FETCH_PAYMENT_REQUEST_BY_ID_FAILED", "AccountPay", {
      id: req.params.id,
      error: error.message,
    });
    console.error("Get Payment Request by ID Error:", error);
    res.status(500).json({ message: "Failed to fetch payment request", error: error.message });
  }
});

// Update payment request
router.post("/updatetopay", upload.array("documents", 5), async (req, res) => { // Changed from upload.single to upload.array
  try {
    const { id, projectId, purpose, payToName, account, ifsc, approvedAmount, approvalBy, type, status, existingDocumentPaths } = req.body;
    const userEmail = req.headers["user-email"] || "unknown@pragyavani.com";
    const createdByName = getCreatedByName(userEmail);

    // Parse existing document paths if provided
    let documentPaths = [];
    if (existingDocumentPaths) {
      try {
        documentPaths = JSON.parse(existingDocumentPaths);
      } catch (e) {
        documentPaths = [];
      }
    }

    // Add new uploaded files
    if (req.files && req.files.length > 0) {
      const newPaths = req.files.map(file => `/Uploads/${file.filename}`);
      documentPaths = [...documentPaths, ...newPaths];
    }

    const documentPathsJson = JSON.stringify(documentPaths); // Convert to JSON for storage

    if (!id) {
      return res.status(400).json({ message: "Payment request ID is required for update" });
    }

    const parsedAmount = parseFloat(approvedAmount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      return res.status(400).json({ message: "Invalid approved amount" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("documentPaths", sql.NVarChar, documentPathsJson) // Changed from documentPath to documentPaths
      .input("projectId", sql.NVarChar, projectId || null)
      .input("purpose", sql.NVarChar, purpose || null)
      .input("payToName", sql.NVarChar, payToName)
      .input("account", sql.NVarChar, account)
      .input("ifsc", sql.NVarChar, ifsc)
      .input("approvedAmount", sql.Decimal(18, 2), parsedAmount)
      .input("approvalBy", sql.NVarChar, approvalBy || null)
      .input("createdBy", sql.NVarChar, userEmail)
      .input("type", sql.NVarChar, type || "Miscellaneous")
      .input("status", sql.NVarChar, status || "Payment Done")
      .query(`
        UPDATE account_payments
        SET documentPaths = @documentPaths, projectId = @projectId, purpose = @purpose, payToName = @payToName,
            account = @account, ifsc = @ifsc, approvedAmount = @approvedAmount, approvalBy = @approvalBy,
            createdBy = @createdBy, type = @type, status = @status
        WHERE id = @id
      `);

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "UPDATE_PAYMENT_REQUEST", "AccountPay", {
        id,
        found: false,
      });
      return res.status(404).json({ message: "Payment request not found" });
    }

    // Update status in miscellaneous_requests or project_requests if status is "Payment Done"
    const poolRaiseRequest = await poolPromiseRaiseRequest;
    if (status === "Payment Done") {
      if (type === "Miscellaneous" && purpose) {
        await poolRaiseRequest
          .request()
          .input("purpose", sql.NVarChar, purpose)
          .input("status", sql.NVarChar, "Payment Done")
          .query(`
            UPDATE miscellaneous_requests
            SET status = @status
            WHERE purpose = @purpose AND status IN ('Approved', 'Pending for Approval')
          `);
      } else if (type === "Project" && projectId) {
        await poolRaiseRequest
          .request()
          .input("projectId", sql.NVarChar, projectId)
          .input("status", sql.NVarChar, "Payment Done")
          .query(`
            UPDATE project_requests
            SET status = @status
            WHERE projectId = @projectId AND status IN ('Approved', 'Pending for Approval')
          `);
      }
    }

    // Create document links for email
    const documentLinks = documentPaths.map((path, index) => {
      const filename = path.split('/').pop();
      return `<a href="http://localhost:8005${path}">Document ${index + 1}</a>`;
    }).join('<br>');

    // Log the update action
    await saveLog(req, "UPDATE_PAYMENT_REQUEST", "AccountPay", {
      id,
      projectId,
      purpose,
      payToName,
      amount: parsedAmount,
      type,
      status,
      documentCount: documentPaths.length,
      found: true,
    });

    // Email notification
    const subject = `Payment Successfully Paid: ${payToName || "N/A"}`;
    const description = `Payment Successfully Paid\nPay To: ${payToName || "N/A"}\nAccount: ${account || "N/A"}\nIFSC: ${ifsc || "N/A"}\nAmount: ${parsedAmount}\nApproved By: ${approvalBy || "N/A"}\nCreated By: ${createdByName || "N/A"}\nDocuments: ${documentLinks || "No documents uploaded"}`;
    await sendEmailNotification(userEmail, null, subject, description, ["pragya@pragyavani.com", "manoj@pragyavani.com"]);

    res.status(200).json({
      message: "Payment request updated successfully",
      documentPaths: documentPaths // Return the updated document paths
    });
  } catch (error) {
    // Log the failed update action
    await saveLog(req, "UPDATE_PAYMENT_REQUEST_FAILED", "AccountPay", {
      id: req.body.id,
      projectId: req.body.projectId,
      purpose: req.body.purpose,
      payToName: req.body.payToName,
      amount: req.body.approvedAmount,
      error: error.message,
    });
    console.error("Update Payment Request Error:", error);
    res.status(500).json({ message: "Failed to update payment request", error: error.message });
  }
});

// Delete payment request
router.post("/deletetopay/:id", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("id", sql.Int, req.params.id)
      .query("UPDATE account_payments SET isActive = 0 WHERE id = @id");

    if (result.rowsAffected[0] === 0) {
      await saveLog(req, "DELETE_PAYMENT_REQUEST", "AccountPay", {
        id: req.params.id,
        found: false,
      });
      return res.status(404).json({ message: "Payment request not found" });
    }

    // Log the delete action
    await saveLog(req, "DELETE_PAYMENT_REQUEST", "AccountPay", {
      id: req.params.id,
      found: true,
    });

    res.status(200).json({ message: "Payment request deleted successfully" });
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_PAYMENT_REQUEST_FAILED", "AccountPay", {
      id: req.params.id,
      error: error.message,
    });
    console.error("Delete Payment Request Error:", error);
    res.status(500).json({ message: "Failed to delete payment request", error: error.message });
  }
});

// Check if payment already exists for a raise request
router.get("/checkpaymentexists/:id/:type", async (req, res) => {
  try {
    const { id, type } = req.params;

    if (!id || !type) {
      return res.status(400).json({ message: "Raise request ID and type are required" });
    }

    const pool = await poolPromise;
    const result = await pool
      .request()
      .input("raiseRequestId", sql.Int, parseInt(id))
      .input("raiseRequestType", sql.NVarChar, type)
      .query(`
        SELECT id, createdAt, approvedAmount, payToName 
        FROM account_payments 
        WHERE raiseRequestId = @raiseRequestId 
        AND raiseRequestType = @raiseRequestType 
        AND isActive = 1
      `);

    if (result.recordset.length > 0) {
      const payment = result.recordset[0];
      res.status(200).json({
        exists: true,
        paymentId: payment.id,
        paymentDate: payment.createdAt,
        amount: payment.approvedAmount,
        payToName: payment.payToName
      });
    } else {
      res.status(200).json({ exists: false, paymentId: null });
    }
  } catch (error) {
    console.error("Check Payment Exists Error:", error);
    res.status(500).json({ message: "Failed to check payment existence", error: error.message });
  }
});

module.exports = router;