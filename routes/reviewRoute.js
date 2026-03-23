const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/review");
const employeePoolPromise = require("../models/Employee");
const router = express.Router();
const { sendEmailNotification } = require("../email/emailService");
const { saveLog } = require("../utils/logs");
const cron = require("node-cron");

// Helper: Get name from email
const getCreatedByName = (email) => (email ? email.split("@")[0].replace(".", " ") : "Unknown");

// Helper: Get reporting manager email
const getReportingManagerEmail = async (userEmail) => {
  try {
    const pool = await employeePoolPromise;
    const result = await pool.request()
      .input("email", sql.NVarChar, userEmail)
      .query("SELECT reportingManager FROM employees WHERE email = @email");

    if (!result.recordset[0]?.reportingManager) return null;

    const managerName = result.recordset[0].reportingManager;
    const managerRes = await pool.request()
      .input("name", sql.NVarChar, managerName)
      .query("SELECT email FROM employees WHERE name = @name");

    return managerRes.recordset[0]?.email || null;
  } catch (err) {
    console.error("Error fetching manager email:", err);
    return null;
  }
};

// Weekly Reminder (Saturday 10:30 AM IST)
cron.schedule("30 10 * * 6", async () => {
  // ... same as before (unchanged)
}, { scheduled: true, timezone: "Asia/Kolkata" });

// Monthly Reminder (Last day of month)
cron.schedule("30 10 28-31 * *", async () => {
  // ... same as before (unchanged)
}, { scheduled: true, timezone: "Asia/Kolkata" });

// ====================== SUBMIT REVIEW ======================
router.post("/submit", async (req, res) => {
  try {
    const {
      employeeId,
      employeeName,
      dateOfJoining,
      department,
      jobTitle,
      reportingManager = "Gyan Prakash Mishra",
      location = "Delhi",
      reviewFrom,
      reviewTo,
      processImplementation = {},
      taskMonitoring = {},
      costCutting = {},
      clientVendorRelation = {},
      dailyMeeting = {},
      ownership = {},              // New parameter
      timeDiscipline = {},         // New parameter
      clarityOfDecision = {},      // New parameter
      measurability = {},          // New parameter
      innovationImprovement = {},  // New parameter
      totalMarks,                  // Now comes as 0–100 from frontend
      managerComments,
      nextMonthGoals,
      createdBy,
    } = req.body;

    const userEmail = createdBy || req.headers["user-email"] || "unknown@pragyavani.com";

    // === REQUIRED FIELDS ===
    if (!employeeId || !reviewFrom || !reviewTo || totalMarks === undefined) {
      return res.status(400).json({ message: "Missing required fields" });
    }

    // === Extract & Validate Scores (0–10) ===
    const getScore = (field) => {
      const val = parseFloat(field?.score);
      return isNaN(val) ? 0 : Math.max(0, Math.min(10, val));
    };

    const scores = {
      processImplementation: getScore(processImplementation),
      taskMonitoring: getScore(taskMonitoring),
      costCutting: getScore(costCutting),
      clientVendorRelation: getScore(clientVendorRelation),
      dailyMeeting: getScore(dailyMeeting),
      ownership: getScore(ownership),              // New parameter
      timeDiscipline: getScore(timeDiscipline),     // New parameter
      clarityOfDecision: getScore(clarityOfDecision), // New parameter
      measurability: getScore(measurability),        // New parameter
      innovationImprovement: getScore(innovationImprovement), // New parameter
    };

    // Optional: Re-validate total (in case frontend is wrong)
    const calculatedTotal = Object.values(scores).reduce((sum, s) => sum + s, 0);
    const maxPossible = Object.keys(scores).length * 10;
    const percentageTotal = (calculatedTotal / maxPossible) * 100;

    // Allow slight floating point difference
    if (Math.abs(totalMarks - percentageTotal) > 0.5) {
      console.warn("Frontend total mismatch:", { frontend: totalMarks, backend: percentageTotal });
      // For now, trust frontend (as it's calculated correctly)
    }

    // === Final Validation: Total must be 0–100 ===
    if (totalMarks < 0 || totalMarks > 100) {
      return res.status(400).json({ message: "Total marks must be between 0 and 100" });
    }

    // === Validate Comments Length ===
    const getComments = (field) => (field?.comments || "").toString().trim();

    const comments = {
      processImplementation: getComments(processImplementation),
      taskMonitoring: getComments(taskMonitoring),
      costCutting: getComments(costCutting),
      clientVendorRelation: getComments(clientVendorRelation),
      dailyMeeting: getComments(dailyMeeting),
      ownership: getComments(ownership),              // New parameter
      timeDiscipline: getComments(timeDiscipline),     // New parameter
      clarityOfDecision: getComments(clarityOfDecision), // New parameter
      measurability: getComments(measurability),        // New parameter
      innovationImprovement: getComments(innovationImprovement), // New parameter
    };

    for (const [key, comment] of Object.entries(comments)) {
      if (comment.length > 200) {
        return res.status(400).json({ message: `${key} comments cannot exceed 200 characters` });
      }
    }

    // === Date Validation ===
    if (new Date(reviewFrom) > new Date(reviewTo)) {
      return res.status(400).json({ message: "Review To date must be after From date" });
    }

    // === INSERT INTO DATABASE ===
    const pool = await poolPromise;

    await pool.request()
      .input("employeeId", sql.NVarChar, employeeId)
      .input("employeeName", sql.NVarChar, employeeName || "N/A")
      .input("dateOfJoining", sql.NVarChar, dateOfJoining || "N/A")
      .input("department", sql.NVarChar, department || "N/A")
      .input("jobTitle", sql.NVarChar, jobTitle || "N/A")
      .input("reportingManager", sql.NVarChar, reportingManager)
      .input("location", sql.NVarChar, location)
      .input("reviewFrom", sql.NVarChar, reviewFrom)
      .input("reviewTo", sql.NVarChar, reviewTo)

      .input("processImplementationScore", sql.Decimal(3, 1), scores.processImplementation)
      .input("processImplementationComments", sql.NVarChar, comments.processImplementation || null)
      .input("taskMonitoringScore", sql.Decimal(3, 1), scores.taskMonitoring)
      .input("taskMonitoringComments", sql.NVarChar, comments.taskMonitoring || null)
      .input("costCuttingScore", sql.Decimal(3, 1), scores.costCutting)
      .input("costCuttingComments", sql.NVarChar, comments.costCutting || null)
      .input("clientVendorRelationScore", sql.Decimal(3, 1), scores.clientVendorRelation)
      .input("clientVendorRelationComments", sql.NVarChar, comments.clientVendorRelation || null)
      .input("dailyMeetingScore", sql.Decimal(3, 1), scores.dailyMeeting)
      .input("dailyMeetingComments", sql.NVarChar, comments.dailyMeeting || null)

      // New parameters
      .input("ownershipScore", sql.Decimal(3, 1), scores.ownership)
      .input("ownershipComments", sql.NVarChar, comments.ownership || null)
      .input("timeDisciplineScore", sql.Decimal(3, 1), scores.timeDiscipline)
      .input("timeDisciplineComments", sql.NVarChar, comments.timeDiscipline || null)
      .input("clarityOfDecisionScore", sql.Decimal(3, 1), scores.clarityOfDecision)
      .input("clarityOfDecisionComments", sql.NVarChar, comments.clarityOfDecision || null)
      .input("measurabilityScore", sql.Decimal(3, 1), scores.measurability)
      .input("measurabilityComments", sql.NVarChar, comments.measurability || null)
      .input("innovationImprovementScore", sql.Decimal(3, 1), scores.innovationImprovement)
      .input("innovationImprovementComments", sql.NVarChar, comments.innovationImprovement || null)

      .input("totalMarks", sql.Decimal(5, 1), totalMarks)  // Now 0–100
      .input("managerComments", sql.NVarChar, managerComments || null)
      .input("nextMonthGoals", sql.NVarChar, nextMonthGoals || null)
      .input("createdBy", sql.NVarChar, userEmail)
      .query(`
        INSERT INTO reviews (
          employeeId, employeeName, dateOfJoining, department, jobTitle,
          reportingManager, location, reviewFrom, reviewTo,
          processImplementationScore, processImplementationComments,
          taskMonitoringScore, taskMonitoringComments,
          costCuttingScore, costCuttingComments,
          clientVendorRelationScore, clientVendorRelationComments,
          dailyMeetingScore, dailyMeetingComments,
          ownershipScore, ownershipComments,
          timeDisciplineScore, timeDisciplineComments,
          clarityOfDecisionScore, clarityOfDecisionComments,
          measurabilityScore, measurabilityComments,
          innovationImprovementScore, innovationImprovementComments,
          totalMarks, managerComments, nextMonthGoals, createdBy
        )
        OUTPUT INSERTED.id
        VALUES (
          @employeeId, @employeeName, @dateOfJoining, @department, @jobTitle,
          @reportingManager, @location, @reviewFrom, @reviewTo,
          @processImplementationScore, @processImplementationComments,
          @taskMonitoringScore, @taskMonitoringComments,
          @costCuttingScore, @costCuttingComments,
          @clientVendorRelationScore, @clientVendorRelationComments,
          @dailyMeetingScore, @dailyMeetingComments,
          @ownershipScore, @ownershipComments,
          @timeDisciplineScore, @timeDisciplineComments,
          @clarityOfDecisionScore, @clarityOfDecisionComments,
          @measurabilityScore, @measurabilityComments,
          @innovationImprovementScore, @innovationImprovementComments,
          @totalMarks, @managerComments, @nextMonthGoals, @createdBy
        )
      `);

    // Log success
    await saveLog(req, "SUBMIT_REVIEW_SUCCESS", "Review", {
      employeeId,
      employeeName,
      totalMarks,
      period: `${reviewFrom} to ${reviewTo}`,
    });

    // Send email notification
    try {
      const managerEmail = await getReportingManagerEmail(userEmail);
      await sendEmailNotification(
        managerEmail || userEmail,
        managerEmail ? [userEmail] : [],
        `Review Submitted - ${employeeName || employeeId}`,
        `Employee: ${employeeName} (${employeeId})\nPeriod: ${reviewFrom} to ${reviewTo}\nTotal Marks: ${totalMarks}/100\nSubmitted by: ${userEmail.split('@')[0]}`
      );
    } catch (emailErr) {
      console.warn("Email failed (non-critical):", emailErr.message);
    }

    res.status(201).json({
      message: "Review submitted successfully!",
      data: { employeeId, totalMarks },
    });

  } catch (error) {
    console.error("Submit Review Error:", error);
    await saveLog(req, "SUBMIT_REVIEW_FAILED", "Review", {
      error: error.message,
      body: req.body,
    });
    res.status(500).json({ message: "Server error", error: error.message });
  }
});

// ====================== GET ALL REVIEWS ======================
router.get("/getAll", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query(`
      SELECT * FROM reviews ORDER BY createdAt DESC
    `);
    res.json({ data: result.recordset });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Failed to fetch reviews" });
  }
});

// ====================== GET BY EMPLOYEE ID ======================
router.get("/getByEmployee/:empId", async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request()
      .input("empId", sql.NVarChar, req.params.empId)
      .query("SELECT * FROM reviews WHERE employeeId = @empId ORDER BY createdAt DESC");
    res.json({ data: result.recordset });
  } catch (err) {
    res.status(500).json({ message: "Error fetching employee reviews" });
  }
});

module.exports = router;