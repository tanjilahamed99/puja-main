require('dotenv').config();
const app = require('./src/app');
const connectDB = require('./src/config/db');
const { startReconciler } = require('./src/utils/famPay');

const PORT = process.env.PORT || 5000;

connectDB().then(() => {
  app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
  if ((process.env.PAYMENT_PROVIDER || '').toLowerCase() === 'upigateway') startReconciler();
});
