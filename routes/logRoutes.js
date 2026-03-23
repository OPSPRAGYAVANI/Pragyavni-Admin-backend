const express = require("express");
const router = express.Router();
const { saveLog, getLogs } = require("../utils/logs");

// Get activity logs for frontend
router.get("/", async (req, res) => {
  try {
    const logs = await getLogs(req);
    await saveLog(req, "FETCH_ACTIVITY_LOGS", "Logs", {
      filterEmail: req.query.filterEmail,
      action: req.query.action,
      module: req.query.module,
      recordCount: logs.length,
    });
    res.status(200).json({ data: logs });
  } catch (error) {
    await saveLog(req, "FETCH_ACTIVITY_LOGS_FAILED", "Logs", {
      filterEmail: req.query.filterEmail,
      action: req.query.action,
      module: req.query.module,
      error: error.message,
    });
    console.error("Get Activity Logs Error:", error);
    res.status(500).json({ message: "Failed to fetch activity logs", error: error.message });
  }
});

module.exports = router;