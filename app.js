(async () => {
    const fs = require('fs')
    const https = require('https')
    const express = require("express");
    const moment = require("moment");
    // Desativa os avisos de descontinuação do Moment ao tratar datas no formato legado
    moment.suppressDeprecationWarnings = true;
    require("dotenv-safe").config({ allowEmptyValues: true });

    let app = express();
    const port = process.env.PORT;
    const bodyParser = require('body-parser')

    const { exec } = require("child_process");

    // app.use(bodyParser.json());
    app.use(bodyParser.json({limit: '50mb'}));
    app.use(bodyParser.urlencoded({limit: '50mb', extended: true}));

    var cors = require('cors');
    app.use(cors({ origin: '*' }));

    const endpoints = require('./endpoints')

    app = endpoints(app)

    if (process.env.NODE_ENV !== 'test') {
        if(process.env.MODE == 'HTTPS'){
            var options = {
                key: fs.readFileSync(process.env.SSL_KEY),
                cert: fs.readFileSync(process.env.SSL_CERT),
            };

            https.createServer(options, app).listen(port, function(){
                console.log(`Api rodando em https://localhost:${process.env.PORT}`);
            });
        }else{
            app.listen(process.env.PORT, "0.0.0.0", () => {
                console.log(`Api rodando em http://localhost:${process.env.PORT}`);
            });
        }
        
        // Inicializa rotinas agendadas (cron)
        const openFinanceCron = require('./services/financeiro/open_finance_cron');
        openFinanceCron.iniciarCron();
        require('./services/financeiro/conciliadora/aviso_cron').iniciarCron();
        
        //exec("mount -t cifs //192.168.15.150/SISTEMAXKEY " + process.env.PASTA_SAX + " -o username='xkey',password='Alf@7410147'")d
    }

    const swaggerUi = require('swagger-ui-express')
    const swaggerFile = require('./swagger_output.json')

    app.use('/doc', swaggerUi.serve, swaggerUi.setup(swaggerFile))
    require('./endpoints')(app)

    module.exports = app;
})();