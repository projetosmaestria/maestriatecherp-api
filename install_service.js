var Service = require('node-windows').Service;

// Create a new service object
var svc = new Service({
  name:'SaxWeb 3.0 API',
  description: '',
  script: 'C:\\SaxWeb3-API\\app.js'
});

// Listen for the "install" event, which indicates the
// process is available as a service.
svc.on('install',function(){
    svc.start();
});
// svc.on('uninstall',function(){
//     console.log('Desinstalação completa')
// });

svc.install();
//svc.uninstall();