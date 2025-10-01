#!/usr/bin/env node

// Debug script to check environment variables
console.log('=== Environment Configuration Debug ===\n');

const envVars = [
  'VITE_APP_USER_POOL_ID',
  'VITE_APP_USER_POOL_CLIENT_ID', 
  'VITE_APP_IDENTITY_POOL_ID',
  'VITE_APP_REGION',
  'VITE_APP_API_ENDPOINT',
  'VITE_APP_BYPASS_AUTH'
];

envVars.forEach(varName => {
  const value = process.env[varName];
  const hasTokenPlaceholder = value && value.includes('Token[');
  const status = !value ? '❌ MISSING' : hasTokenPlaceholder ? '⚠️  TOKEN PLACEHOLDER' : '✅ OK';
  
  console.log(`${varName}: ${status}`);
  if (value) {
    console.log(`  Value: ${value}`);
  }
  console.log('');
});

console.log('=== Recommendations ===');
if (process.env.VITE_APP_BYPASS_AUTH === 'true') {
  console.log('✅ Auth bypass is enabled - app should work without valid user pool config');
} else {
  const userPoolId = process.env.VITE_APP_USER_POOL_ID;
  const clientId = process.env.VITE_APP_USER_POOL_CLIENT_ID;
  
  if (!userPoolId || userPoolId.includes('Token[')) {
    console.log('❌ Invalid VITE_APP_USER_POOL_ID - check your .env.local file');
  }
  if (!clientId || clientId.includes('Token[')) {
    console.log('❌ Invalid VITE_APP_USER_POOL_CLIENT_ID - check your .env.local file');
  }
  
  if (userPoolId && clientId && !userPoolId.includes('Token[') && !clientId.includes('Token[')) {
    console.log('✅ User pool configuration looks valid');
  }
}