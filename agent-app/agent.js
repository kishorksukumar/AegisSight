require('dotenv').config();
const { io } = require("socket.io-client");
const axios = require("axios");
const os = require("os");
const cron = require("node-cron");
const { performBackup, performRestore, deleteArchive } = require("./backup");

const AEGISSIGHT_URL = process.env.AEGISSIGHT_URL || "http://localhost:4000";
const AGENT_ID = process.env.AGENT_ID || `agent-${os.hostname()}`;
const AGENT_TOKEN = process.env.AGENT_TOKEN;

if (!AGENT_TOKEN) {
  console.error('FATAL: AGENT_TOKEN environment variable is not set. Please set it in your .env file.');
  process.exit(1);
}

if (!process.env.AGENT_ID) {
  console.warn(`WARNING: AGENT_ID not set, using hostname-derived default: ${AGENT_ID}`);
}

const socket = io(AEGISSIGHT_URL, {
  auth: { token: AGENT_TOKEN, agent_id: AGENT_ID }
});

let currentJobs = [];
let cronTasks = {};
let telemetryInterval;
const runningJobs = new Set();

socket.on("connect", () => {
  console.log("Connected to AegisSight:", AEGISSIGHT_URL);
  
  socket.emit("agent:register", {
    id: AGENT_ID,
    hostname: os.hostname(),
    ip_address: Object.values(os.networkInterfaces()).flat().find(i => i.family === 'IPv4' && !i.internal)?.address || '127.0.0.1',
    platform: os.platform()
  });

  fetchJobs();
  
  if (telemetryInterval) clearInterval(telemetryInterval);
  telemetryInterval = setInterval(() => {
    const ramTotal = os.totalmem();
    const ramFree = os.freemem();
    const cpuLoad = os.loadavg()[0].toFixed(2);
    const ramUsage = ((ramTotal - ramFree) / ramTotal * 100).toFixed(2);
    const uptime = os.uptime();
    
    socket.emit('agent:telemetry', {
      id: AGENT_ID,
      cpu_load: cpuLoad,
      ram_usage: ramUsage,
      uptime: uptime
    });
  }, 10000);
});

socket.on("disconnect", () => {
  console.log("Disconnected from AegisSight");
  if (telemetryInterval) clearInterval(telemetryInterval);
});

async function fetchJobs() {
  try {
    const res = await axios.get(`${AEGISSIGHT_URL}/api/agents/${AGENT_ID}/jobs`, {
      headers: { Authorization: `Bearer ${AGENT_TOKEN}` }
    });
    let jobs = [];
    let timezone = 'UTC';
    if (Array.isArray(res.data)) {
      jobs = res.data;
    } else if (res.data && Array.isArray(res.data.jobs)) {
      jobs = res.data.jobs;
      timezone = res.data.timezone || 'UTC';
    }
    currentJobs = jobs;
    console.log(`Fetched ${currentJobs.length} backup jobs. Timezone: ${timezone}`);
    scheduleJobs(timezone);
  } catch(err) {
    console.error("Failed to fetch jobs:", err.message);
  }
}

function scheduleJobs(timezone = 'UTC') {
  // Clear existing
  for (const taskId in cronTasks) {
    cronTasks[taskId].stop();
  }
  cronTasks = {};

  currentJobs.forEach(job => {
    if (!job.is_active) return;

    if (!cron.validate(job.cron_schedule)) {
      console.error(`Skipping job '${job.name}' (${job.id}): invalid cron expression '${job.cron_schedule}'`);
      return;
    }

    try {
      console.log(`Scheduling job '${job.name}' with cron: ${job.cron_schedule} in timezone ${timezone}`);
      const task = cron.schedule(job.cron_schedule, () => {
        console.log(`Executing Cron Job: ${job.name}`);
        executeJob(job);
      }, {
        timezone: timezone
      });
      cronTasks[job.id] = task;
    } catch (err) {
      console.error(`Failed to schedule job '${job.name}':`, err.message);
    }
  });
}

async function executeJob(job) {
  if (runningJobs.has(job.id)) {
    console.warn(`WARNING: Job '${job.name}' (${job.id}) is already running. Skipping execution to prevent overlapping.`);
    return;
  }

  runningJobs.add(job.id);
  const historyId = `hist-${Date.now()}`;
  
  // Start job
  socket.emit('agent:job_status', {
    history_id: historyId,
    job_id: job.id,
    status: 'running',
    progress: 0,
    logs: 'Started backup job'
  });

  try {
    const result = await performBackup(job, (progressEvents) => {
      socket.emit('agent:job_status', {
        history_id: historyId,
        job_id: job.id,
        status: 'running',
        progress: progressEvents.percentage || 50,
        logs: progressEvents.logs
      });
    });

    socket.emit('agent:job_status', {
      history_id: historyId,
      job_id: job.id,
      status: 'success',
      progress: 100,
      logs: 'Backup completed successfully',
      archive_name: result.archiveName
    });
    console.log(`Job ${job.name} completed successfully.`);
    
  } catch (error) {
    console.error(`Job ${job.name} failed:`, error);
    socket.emit('agent:job_status', {
      history_id: historyId,
      job_id: job.id,
      status: 'failed',
      progress: 0,
      logs: `Error: ${error.message}`
    });
  } finally {
    runningJobs.delete(job.id);
  }
}

// Debug manual trigger listener
socket.on("agent:trigger_job", (jobId) => {
  const job = currentJobs.find(j => j.id === jobId);
  if (job) executeJob(job);
});

socket.on("agent:trigger_restore", async (options) => {
  const { history_id, restore_id } = options;
  console.log(`Received restore request for history ${history_id}`);
  
  socket.emit('agent:restore_status', {
    restore_id,
    status: 'running',
    progress: 0,
    logs: 'Starting remote restore...'
  });

  try {
    await performRestore(options, (progressEvents) => {
      socket.emit('agent:restore_status', {
        restore_id,
        status: 'running',
        progress: progressEvents.percentage || 50,
        logs: progressEvents.logs
      });
    });

    socket.emit('agent:restore_status', {
      restore_id,
      status: 'success',
      progress: 100,
      logs: 'Restore completed successfully'
    });
    console.log(`Restore ${history_id} completed successfully.`);
  } catch (error) {
    console.error(`Restore ${history_id} failed:`, error);
    socket.emit('agent:restore_status', {
      restore_id,
      status: 'failed',
      progress: 0,
      logs: `Error: ${error.message}`
    });
  }
});

socket.on("agent:reload_jobs", fetchJobs);

socket.on("agent:delete_archive", async (data) => {
  try {
    console.log(`Requested deletion of archive: ${data.archive_name}`);
    await deleteArchive(data);
    console.log(`Archive ${data.archive_name} deleted successfully.`);
  } catch(err) {
    console.error(`Failed to delete archive ${data.archive_name}:`, err.message);
  }
});
