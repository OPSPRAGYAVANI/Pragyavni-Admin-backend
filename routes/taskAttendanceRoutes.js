const express = require("express");
const sql = require("mssql");
const poolPromise = require("../models/TaskAttendance");
const router = express.Router();
const { sendEmailNotification, getEmployeeDetails } = require("../email/emailService");
const { saveLog } = require("../utils/logs"); // Import saveLog

// Middleware to validate Content-Type for POST requests
router.use((req, res, next) => {
  if (req.method === "POST" && !req.is("application/json")) {
    console.log("Invalid Content-Type:", req.headers["content-type"]);
    return res.status(400).json({ message: "Content-Type must be application/json" });
  }
  next();
});

// Function to extract name from email
const getCreatedByName = (email) => {
  if (!email) return 'N/A';
  return email.split('@')[0];
};

// Create Tasks
router.post("/task/create", async (req, res) => {
  try {
    console.log("POST /task/create", { body: req.body, headers: req.headers });
    const { email, name, tasks } = req.body;
    const createdBy = req.headers["user-email"]?.toLowerCase() || "unknown@pragyavani.com";

    if (!email || !name || !tasks || !Array.isArray(tasks) || tasks.length < 5) {
      console.log("Validation failed: Insufficient tasks or missing fields", { email, name, taskCount: tasks?.length });
      return res.status(400).json({ message: "Please provide user email, name, and at least 5 tasks" });
    }

    const pool = await poolPromise;
    console.log("Database connected");

    const insertedTasks = [];
    for (const task of tasks) {
      if (!task.name || task.name.trim() === "") {
        console.log("Skipping empty task", task);
        continue;
      }
      const status = ["Pending", "Done"].includes(task.status) ? task.status : "Pending";
      const result = await pool
        .request()
        .input("taskName", sql.NVarChar, task.name)
        .input("status", sql.NVarChar, status)
        .input("userEmail", sql.NVarChar, email)
        .input("createdBy", sql.NVarChar, createdBy)
        .query(
          "INSERT INTO tasks (taskName, status, userEmail, createdBy) " +
          "OUTPUT INSERTED.id, INSERTED.formattedTaskId, INSERTED.taskName, INSERTED.status, INSERTED.userEmail, INSERTED.createdBy, INSERTED.createdAt " +
          "VALUES (@taskName, @status, @userEmail, @createdBy)"
        );
      insertedTasks.push(result.recordset[0]);
    }

    if (insertedTasks.length < 5) {
      await saveLog(req, "CREATE_TASKS", "TaskAttendance", {
        email,
        name,
        taskCount: insertedTasks.length,
        reason: "Insufficient valid tasks",
      });
      console.log("Insufficient valid tasks provided", { validTaskCount: insertedTasks.length });
      return res.status(400).json({ message: "At least 5 valid tasks are required" });
    }

    // Log the create action
    await saveLog(req, "CREATE_TASKS", "TaskAttendance", {
      email,
      name,
      taskCount: insertedTasks.length,
      taskIds: insertedTasks.map(task => task.id),
    });

    // Email notification
    try {
      const subject = `New Tasks Created for ${getCreatedByName(createdBy)}`;
      const taskList = insertedTasks.map(task => `- ${task.taskName} (Status: ${task.status})`).join('\n');
      const description = `Dear Sir,\nPlease find below task list for today -\n\n${taskList}\nCreated By: ${getCreatedByName(createdBy)}`;
      
      const employeeDetails = await getEmployeeDetails(email);
      const recipients = [
        email,
        employeeDetails.reportingManagerEmail,
        'pragya@pragyavani.com',
        'manoj@pragyavani.com'
      ].filter(Boolean);

      await sendEmailNotification(email, employeeDetails.reportingManagerEmail, subject, description, recipients);
    } catch (emailError) {
      console.error("Error sending email notification:", emailError.message);
    }

    console.log("Tasks created", insertedTasks);
    res.status(201).json({
      message: "Tasks created successfully",
      data: { tasks: insertedTasks, userName: name, userEmail: email, createdBy },
    });
  } catch (error) {
    // Log the failed create action
    await saveLog(req, "CREATE_TASKS_FAILED", "TaskAttendance", {
      email: req.body.email,
      name: req.body.name,
      taskCount: req.body.tasks?.length,
      error: error.message,
    });
    console.error("Create Task Error:", { message: error.message, stack: error.stack });
    res.status(500).json({ message: "Failed to create tasks", error: error.message });
  }
});

// Get Tasks for a User
router.post("/task/get", async (req, res) => {
  try {
    console.log("POST /task/get", { body: req.body, headers: req.headers });
    const { email } = req.body;

    if (!email) {
      console.log("Validation failed: Email required");
      return res.status(400).json({ message: "User email is required" });
    }

    const pool = await poolPromise;
    console.log("Database connected");

    const result = await pool
      .request()
      .input("userEmail", sql.NVarChar, email)
      .query(`
        SELECT id, formattedTaskId, taskName AS name, status, userEmail, createdBy, createdAt, comment
        FROM tasks
        WHERE userEmail = @userEmail
      `);
    console.log("Tasks retrieved", result.recordset);

    // Log the fetch action
    await saveLog(req, "FETCH_USER_TASKS", "TaskAttendance", {
      email,
      taskCount: result.recordset.length,
    });

    res.status(200).json({
      message: "Tasks retrieved successfully",
      tasks: result.recordset || [],
    });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_USER_TASKS_FAILED", "TaskAttendance", {
      email: req.body.email,
      error: error.message,
    });
    console.error("Get Tasks Error:", { message: error.message, stack: error.stack });
    res.status(500).json({ message: "Failed to fetch tasks", error: error.message });
  }
});

// Get All Tasks
router.get("/tasks/all", async (req, res) => {
  try {
    console.log("GET /tasks/all", { headers: req.headers });
    
    const pool = await poolPromise;
    console.log("Database connected");

    const result = await pool
      .request()
      .query(`
        SELECT 
          id,
          formattedTaskId,
          taskName AS name,
          status,
          userEmail,
          createdBy,
          createdAt,
          comment
        FROM tasks
        ORDER BY createdAt DESC
      `);
    
    const tasks = result.recordset.map(task => ({
      ...task,
      createdByName: getCreatedByName(task.createdBy)
    }));

    // Log the fetch action
    await saveLog(req, "FETCH_ALL_TASKS", "TaskAttendance", {
      taskCount: tasks.length,
    });

    console.log("All tasks retrieved", { taskCount: tasks.length });

    res.status(200).json({
      message: "All tasks retrieved successfully",
      tasks: tasks || [],
    });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ALL_TASKS_FAILED", "TaskAttendance", {
      error: error.message,
    });
    console.error("Get All Tasks Error:", { message: error.message, stack: error.stack });
    res.status(500).json({ message: "Failed to fetch all tasks", error: error.message });
  }
});

// Check-In
router.post("/attendance/checkin", async (req, res) => {
  try {
    console.log("POST /attendance/checkin", { body: req.body, headers: req.headers });
    const { userEmail, taskId } = req.body;
    const createdBy = req.headers["user-email"]?.toLowerCase() || "unknown@pragyavani.com";

    if (!userEmail || !taskId) {
      console.log("Validation failed: Missing fields", { userEmail, taskId });
      return res.status(400).json({ message: "User email and task ID are required" });
    }

    const pool = await poolPromise;
    console.log("Database connected");

    // Check if user has created at least 5 tasks today
    const today = new Date().toISOString().split("T")[0];
    const taskCount = await pool
      .request()
      .input("userEmail", sql.NVarChar, userEmail)
      .input("today", sql.VarChar, today)
      .query(`
        SELECT COUNT(*) as taskCount
        FROM tasks
        WHERE userEmail = @userEmail
        AND CAST(createdAt AS DATE) = @today
      `);

    if (taskCount.recordset[0].taskCount < 5) {
      await saveLog(req, "CHECKIN", "TaskAttendance", {
        userEmail,
        taskId,
        taskCount: taskCount.recordset[0].taskCount,
        reason: "Insufficient tasks",
      });
      console.log("Insufficient tasks for check-in", { taskCount: taskCount.recordset[0].taskCount });
      return res.status(400).json({ message: "Please create at least 5 tasks before checking in" });
    }

    const taskCheck = await pool
      .request()
      .input("taskId", sql.Int, taskId)
      .input("userEmail", sql.NVarChar, userEmail)
      .query("SELECT id FROM tasks WHERE id = @taskId AND userEmail = @userEmail");

    if (taskCheck.recordset.length === 0) {
      await saveLog(req, "CHECKIN", "TaskAttendance", {
        userEmail,
        taskId,
        found: false,
      });
      console.log("Task not found", { taskId, userEmail });
      return res.status(404).json({ message: "Task not found or not assigned to this user" });
    }

    const existingCheckIn = await pool
      .request()
      .input("userEmail", sql.NVarChar, userEmail)
      .input("taskId", sql.Int, taskId)
      .input("today", sql.VarChar, today)
      .query(`
        SELECT id 
        FROM attendance 
        WHERE userEmail = @userEmail 
        AND taskId = @taskId 
        AND CAST(checkInTime AS DATE) = @today
        AND checkOutTime IS NULL
      `);

    if (existingCheckIn.recordset.length > 0) {
      await saveLog(req, "CHECKIN", "TaskAttendance", {
        userEmail,
        taskId,
        reason: "Already checked in",
      });
      console.log("Already checked in", { taskId, userEmail });
      return res.status(400).json({ message: "Already checked in for this task today" });
    }

    const checkInTime = new Date();
    await pool
      .request()
      .input("userEmail", sql.NVarChar, userEmail)
      .input("taskId", sql.Int, taskId)
      .input("checkInTime", sql.DateTime, checkInTime)
      .input("createdBy", sql.NVarChar, createdBy)
      .query(`
        INSERT INTO attendance (userEmail, taskId, checkInTime, createdBy)
        VALUES (@userEmail, @taskId, @checkInTime, @createdBy)
      `);
    
    // Log the check-in action
    await saveLog(req, "CHECKIN", "TaskAttendance", {
      userEmail,
      taskId,
      checkInTime: checkInTime.toISOString(),
      success: true,
    });

    console.log("Check-in recorded", { taskId, userEmail });

    res.status(201).json({
      message: "Check-in successful",
      data: { userEmail, taskId, checkInTime: checkInTime.toISOString() },
    });
  } catch (error) {
    // Log the failed check-in action
    await saveLog(req, "CHECKIN_FAILED", "TaskAttendance", {
      userEmail: req.body.userEmail,
      taskId: req.body.taskId,
      error: error.message,
    });
    console.error("Check-In Error:", { message: error.message, stack: error.stack });
    res.status(500).json({ message: "Failed to check in", error: error.message });
  }
});

// Check-Out
router.post("/attendance/checkout", async (req, res) => {
  try {
    console.log("POST /attendance/checkout", { body: req.body, headers: req.headers });
    const { userEmail, taskId } = req.body;
    const createdBy = req.headers["user-email"]?.toLowerCase() || "unknown@pragyavani.com";

    if (!userEmail || !taskId) {
      console.log("Validation failed: Missing fields", { userEmail, taskId });
      return res.status(400).json({ message: "User email and task ID are required" });
    }

    const pool = await poolPromise;
    console.log("Database connected");

    const checkInRecord = await pool
      .request()
      .input("userEmail", sql.NVarChar, userEmail)
      .input("taskId", sql.Int, taskId)
      .query(`
        SELECT TOP 1 id, checkInTime
        FROM attendance
        WHERE userEmail = @userEmail 
        AND taskId = @taskId 
        AND checkOutTime IS NULL
        ORDER BY checkInTime DESC
      `);

    if (checkInRecord.recordset.length === 0) {
      await saveLog(req, "CHECKOUT", "TaskAttendance", {
        userEmail,
        taskId,
        reason: "No active check-in",
      });
      console.log("No active check-in", { taskId, userEmail });
      return res.status(400).json({ message: "No active check-in found for this task" });
    }

    // Check if task status is updated or comment is added
    const taskCheck = await pool
      .request()
      .input("taskId", sql.Int, taskId)
      .input("userEmail", sql.NVarChar, userEmail)
      .query(`
        SELECT status, comment
        FROM tasks
        WHERE id = @taskId AND userEmail = @userEmail
      `);

    const { status, comment } = taskCheck.recordset[0];
    if (status !== "Done" && (!comment || comment.trim() === "")) {
      await saveLog(req, "CHECKOUT", "TaskAttendance", {
        userEmail,
        taskId,
        reason: "Task not updated",
      });
      console.log("Task not updated", { taskId, userEmail });
      return res.status(400).json({ message: "Please update task status to 'Done' or add a comment before checking out" });
    }

    const { id: attendanceId, checkInTime } = checkInRecord.recordset[0];
    const checkOutTime = new Date();
    await pool
      .request()
      .input("attendanceId", sql.Int, attendanceId)
      .input("checkOutTime", sql.DateTime, checkOutTime)
      .query(`
        UPDATE attendance
        SET checkOutTime = @checkOutTime
        WHERE id = @attendanceId
      `);
    
    // Log the check-out action
    await saveLog(req, "CHECKOUT", "TaskAttendance", {
      userEmail,
      taskId,
      attendanceId,
      checkInTime: checkInTime.toISOString(),
      checkOutTime: checkOutTime.toISOString(),
      success: true,
    });

    console.log("Check-out recorded", { taskId, userEmail });

    res.status(200).json({
      message: "Check-out successful",
      data: { userEmail, taskId, checkInTime: checkInTime.toISOString(), checkOutTime: checkOutTime.toISOString() },
    });
  } catch (error) {
    // Log the failed check-out action
    await saveLog(req, "CHECKOUT_FAILED", "TaskAttendance", {
      userEmail: req.body.userEmail,
      taskId: req.body.taskId,
      error: error.message,
    });
    console.error("Check-Out Error:", { message: error.message, stack: error.stack });
    res.status(500).json({ message: "Failed to check out", error: error.message });
  }
});

// Update Task
router.post("/task/update", async (req, res) => {
  try {
    console.log("POST /task/update", { body: req.body, headers: req.headers });
    const { id, taskName, status, userEmail, comment } = req.body;
    const createdBy = req.headers["user-email"]?.toLowerCase() || "unknown@pragyavani.com";

    if (!id || !taskName || !status || !userEmail) {
      console.log("Validation failed: Missing fields", { id, taskName, status, userEmail });
      return res.status(400).json({ message: "Task ID, task name, status, and user email are required" });
    }

    if (!["Pending", "Done"].includes(status)) {
      console.log("Validation failed: Invalid status", status);
      return res.status(400).json({ message: "Status must be 'Pending' or 'Done'" });
    }

    const pool = await poolPromise;
    console.log("Database connected");

    const taskCheck = await pool
      .request()
      .input("id", sql.Int, id)
      .input("userEmail", sql.NVarChar, userEmail)
      .query("SELECT id FROM tasks WHERE id = @id AND userEmail = @userEmail");

    if (taskCheck.recordset.length === 0) {
      await saveLog(req, "UPDATE_TASK", "TaskAttendance", {
        id,
        userEmail,
        found: false,
      });
      console.log("Task not found", { id, userEmail });
      return res.status(404).json({ message: "Task not found or not assigned to this user" });
    }

    const result = await pool
      .request()
      .input("id", sql.Int, id)
      .input("taskName", sql.NVarChar, taskName)
      .input("status", sql.NVarChar, status)
      .input("comment", sql.NVarChar, comment || null)
      .input("createdBy", sql.NVarChar, createdBy)
      .query(`
        UPDATE tasks
        SET taskName = @taskName, status = @status, comment = @comment, createdBy = @createdBy
        WHERE id = @id
      `);
    
    // Log the update action
    await saveLog(req, "UPDATE_TASK", "TaskAttendance", {
      id,
      taskName,
      status,
      userEmail,
      comment: comment || null,
      found: true,
    });

    console.log("Task updated", { id, taskName, status, comment });

    res.status(200).json({
      message: "Task updated successfully",
      data: { id, taskName, status, comment, userEmail, createdBy },
    });
  } catch (error) {
    // Log the failed update action
    await saveLog(req, "UPDATE_TASK_FAILED", "TaskAttendance", {
      id: req.body.id,
      taskName: req.body.taskName,
      status: req.body.status,
      userEmail: req.body.userEmail,
      comment: req.body.comment,
      error: error.message,
    });
    console.error("Update Task Error:", { message: error.message, stack: error.stack });
    res.status(500).json({ message: "Failed to update task", error: error.message });
  }
});

// Get Attendance
router.post("/attendance/get", async (req, res) => {
  try {
    console.log("POST /attendance/get", { body: req.body, headers: req.headers });
    const { userEmail } = req.body;

    if (!userEmail) {
      console.log("Validation failed: Email required");
      return res.status(400).json({ message: "User email is required" });
    }

    const pool = await poolPromise;
    console.log("Database connected");

    const result = await pool
      .request()
      .input("userEmail", sql.NVarChar, userEmail)
      .query(`
        SELECT id, userEmail, taskId, checkInTime, checkOutTime, createdBy, createdAt
        FROM attendance
        WHERE userEmail = @userEmail
        AND CAST(checkInTime AS DATE) = CAST(GETDATE() AS DATE)
      `);
    
    // Log the fetch action
    await saveLog(req, "FETCH_ATTENDANCE", "TaskAttendance", {
      userEmail,
      recordCount: result.recordset.length,
    });

    console.log("Attendance retrieved", result.recordset);

    res.status(200).json({
      message: "Attendance retrieved successfully",
      attendance: result.recordset || [],
    });
  } catch (error) {
    // Log the failed fetch action
    await saveLog(req, "FETCH_ATTENDANCE_FAILED", "TaskAttendance", {
      userEmail: req.body.userEmail,
      error: error.message,
    });
    console.error("Get Attendance Error:", { message: error.message, stack: error.stack });
    res.status(500).json({ message: "Failed to fetch attendance", error: error.message });
  }
});

// Delete Task
router.post("/task/delete", async (req, res) => {
  let transaction;
  try {
    console.log("POST /task/delete", { body: req.body, headers: req.headers });

    if (!req.body || typeof req.body !== "object") {
      console.log("Validation failed: Missing or invalid body");
      return res.status(400).json({ message: "Request body is required and must be a valid JSON object" });
    }

    const { id, userEmail } = req.body;

    if (!id || isNaN(id) || id <= 0) {
      console.log("Validation failed: Invalid task ID", { id });
      return res.status(400).json({ message: "Valid task ID is required (must be a positive integer)" });
    }
    if (!userEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(userEmail)) {
      console.log("Validation failed: Invalid user email", { userEmail });
      return res.status(400).json({ message: "Valid user email is required" });
    }

    const pool = await poolPromise;
    console.log("Database connected");

    transaction = new sql.Transaction(pool);
    await transaction.begin();
    console.log("Transaction started", { id, userEmail });

    const taskCheck = await transaction
      .request()
      .input("id", sql.Int, id)
      .input("userEmail", sql.NVarChar, userEmail)
      .query("SELECT id FROM tasks WHERE id = @id AND userEmail = @userEmail");

    if (taskCheck.recordset.length === 0) {
      await saveLog(req, "DELETE_TASK", "TaskAttendance", {
        id,
        userEmail,
        found: false,
      });
      console.log("Task not found", { id, userEmail });
      await transaction.rollback();
      return res.status(404).json({ message: "Task not found or not assigned to this user" });
    }

    console.log("Deleting attendance records", { taskId: id });
    await transaction
      .request()
      .input("taskId", sql.Int, id)
      .query("DELETE FROM attendance WHERE taskId = @taskId");
    console.log("Attendance records deleted", { taskId: id });

    await transaction
      .request()
      .input("id", sql.Int, id)
      .query("DELETE FROM tasks WHERE id = @id");
    console.log("Task deleted", { id });

    // Log the delete action
    await saveLog(req, "DELETE_TASK", "TaskAttendance", {
      id,
      userEmail,
      found: true,
    });

    await transaction.commit();
    console.log("Transaction committed", { id });

    res.status(200).json({ message: "Task deleted successfully" });
  } catch (error) {
    // Log the failed delete action
    await saveLog(req, "DELETE_TASK_FAILED", "TaskAttendance", {
      id: req.body.id,
      userEmail: req.body.userEmail,
      error: error.message,
    });
    console.error("Delete Task Error:", {
      message: error.message,
      stack: error.stack,
      sqlError: error.sqlMessage || "N/A",
      sqlCode: error.code || "N/A"
    });
    if (transaction) {
      try {
        await transaction.rollback();
        console.log("Transaction rolled back", { id });
      } catch (rollbackError) {
        console.error("Rollback Error:", {
          message: rollbackError.message,
          stack: rollbackError.stack
        });
      }
    }
    let errorMessage = "Failed to delete task";
    if (error.code === "EFOREIGNKEY") {
      errorMessage = "Cannot delete task due to associated attendance records or other constraints";
    } else if (error.code === "ECONNREFUSED" || error.code === "ETIMEOUT") {
      errorMessage = "Database connection error";
    } else {
      errorMessage = error.message || errorMessage;
    }
    res.status(500).json({ message: errorMessage, error: error.message });
  }
});

module.exports = router;