#!/usr/bin/env node

/**
 * Download YAMNet TFJS Model to /public/models/yamnet/
 * 
 * This script downloads the YAMNet model files from a CORS-friendly source
 * and places them in the Next.js public directory for local serving.
 * 
 * Usage: npm run download:yamnet
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import https from 'https';
import http from 'http';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Base URL for YAMNet model (CORS-friendly source)
// TensorFlow Hub TFJS model URLs
const BASE_URLS = [
  'https://tfhub.dev/google/yamnet/tfjs/1/',
  'https://tfhub.dev/tensorflow/tfjs-model/yamnet/tfjs/1/',
  'https://storage.googleapis.com/tfjs-models/savedmodel/yamnet/',
];

// Output directory
const OUTPUT_DIR = path.join(__dirname, '..', 'public', 'models', 'yamnet');

/**
 * Download a file from URL to local path
 */
function downloadFile(url, filePath) {
  return new Promise((resolve, reject) => {
    const protocol = url.startsWith('https') ? https : http;
    
    console.log(`Downloading: ${url}`);
    
    const file = fs.createWriteStream(filePath);
    
    protocol.get(url, (response) => {
      if (response.statusCode === 301 || response.statusCode === 302) {
        // Handle redirect
        return downloadFile(response.headers.location, filePath)
          .then(resolve)
          .catch(reject);
      }
      
      if (response.statusCode !== 200) {
        file.close();
        fs.unlinkSync(filePath);
        reject(new Error(`Failed to download ${url}: ${response.statusCode} ${response.statusMessage}`));
        return;
      }
      
      response.pipe(file);
      
      file.on('finish', () => {
        file.close();
        console.log(`✓ Downloaded: ${path.basename(filePath)}`);
        resolve();
      });
    }).on('error', (err) => {
      file.close();
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      reject(err);
    });
  });
}

/**
 * Ensure directory exists
 */
function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
    console.log(`Created directory: ${dirPath}`);
  }
}

/**
 * Main download function
 */
async function downloadYamnetModel() {
  console.log('🚀 Downloading YAMNet model...\n');
  console.log(`Destination: ${OUTPUT_DIR}\n`);
  
  // Ensure output directory exists
  ensureDir(OUTPUT_DIR);
  
  let BASE_URL = null;
  let modelJsonUrl = null;
  let modelJsonPath = null;
  
  // Try each base URL until one works
  for (const url of BASE_URLS) {
    try {
      const testUrl = url + 'model.json';
      console.log(`Trying: ${testUrl}...`);
      
      // Test if model.json exists at this URL using native https/http
      const urlObj = new URL(testUrl);
      const protocol = urlObj.protocol === 'https:' ? https : http;
      
      await new Promise((resolve, reject) => {
        const req = protocol.request(testUrl, { method: 'HEAD' }, (res) => {
          if (res.statusCode === 200 || res.statusCode === 301 || res.statusCode === 302) {
            BASE_URL = url;
            modelJsonUrl = testUrl;
            modelJsonPath = path.join(OUTPUT_DIR, 'model.json');
            console.log(`✓ Found model at: ${url}\n`);
            resolve();
          } else {
            reject(new Error(`Status ${res.statusCode}`));
          }
        });
        req.on('error', reject);
        req.setTimeout(5000, () => {
          req.destroy();
          reject(new Error('Timeout'));
        });
        req.end();
      });
      
      if (BASE_URL) break;
    } catch (error) {
      // Try next URL
      console.log(`  ✗ Failed: ${error.message}`);
      continue;
    }
  }
  
  if (!BASE_URL) {
    throw new Error('Could not find YAMNet model at any of the known URLs. Please check the model location.');
  }
  
  try {
    // Step 1: Download model.json
    console.log('Step 1: Downloading model.json...');
    await downloadFile(modelJsonUrl, modelJsonPath);
    
    // Step 2: Parse model.json to find weight shard files
    console.log('\nStep 2: Parsing model.json...');
    const modelJson = JSON.parse(fs.readFileSync(modelJsonPath, 'utf8'));
    
    // Extract weight file paths from model.json
    const weightFiles = new Set();
    
    // Check weightsManifest (TFJS format)
    if (modelJson.weightsManifest) {
      for (const manifest of modelJson.weightsManifest) {
        if (manifest.paths) {
          for (const weightPath of manifest.paths) {
            weightFiles.add(weightPath);
          }
        }
      }
    }
    
    // Also check for any other weight references
    if (modelJson.modelTopology?.weightsManifest) {
      for (const manifest of modelJson.modelTopology.weightsManifest) {
        if (manifest.paths) {
          for (const weightPath of manifest.paths) {
            weightFiles.add(weightPath);
          }
        }
      }
    }
    
    // Check for weightPaths directly in model.json
    if (modelJson.weightPaths) {
      for (const weightPath of modelJson.weightPaths) {
        weightFiles.add(weightPath);
      }
    }
    
    if (weightFiles.size === 0) {
      console.warn('⚠️  No weight files found in model.json. Model may be in a different format.');
      console.log('Model.json structure (first 500 chars):', JSON.stringify(modelJson, null, 2).substring(0, 500));
      console.log('\n⚠️  Continuing anyway - model may work without explicit weight downloads.');
    } else {
      console.log(`Found ${weightFiles.size} weight file(s) to download.\n`);
      
      // Step 3: Download all weight shard files
      console.log('Step 3: Downloading weight files...');
      for (const weightFile of weightFiles) {
        const weightUrl = BASE_URL + weightFile;
        const weightPath = path.join(OUTPUT_DIR, weightFile);
        
        // Ensure subdirectories exist
        ensureDir(path.dirname(weightPath));
        
        await downloadFile(weightUrl, weightPath);
      }
    }
    
    console.log('\n✅ YAMNet model downloaded successfully!');
    console.log(`\nModel location: ${OUTPUT_DIR}`);
    console.log('Model will be served at: /models/yamnet/model.json');
    console.log('\nNext steps:');
    console.log('1. Restart your dev server');
    console.log('2. Enable YAMNet: Set NEXT_PUBLIC_ENABLE_YAMNET=1 in .env.local');
    console.log('3. Start audio to test YAMNet loading');
    
  } catch (error) {
    console.error('\n❌ Error downloading YAMNet model:');
    console.error(error.message);
    process.exit(1);
  }
}

// Run if called directly
if (import.meta.url === `file://${process.argv[1]}`) {
  downloadYamnetModel();
}

export { downloadYamnetModel };
