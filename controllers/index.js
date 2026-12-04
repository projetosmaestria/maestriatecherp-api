module.exports.index = function(req, res) {
    // Verifica se a requisição veio de um navegador
    const userAgent = req.headers['user-agent'] || '';
    const isBrowser = userAgent.includes('Mozilla') ||
        userAgent.includes('Chrome') ||
        userAgent.includes('Safari') ||
        userAgent.includes('Firefox');

    if (isBrowser && req.accepts('html')) {
        const uptime = process.uptime();
        const hours = Math.floor(uptime / 3600);
        const minutes = Math.floor((uptime % 3600) / 60);
        const seconds = Math.floor(uptime % 60);

        const htmlResponse = `
        <!DOCTYPE html>
        <html lang="pt-BR">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
            <title>MaestriaTech API - Status</title>
            <link rel="icon" type="image/png" href="/maestriatech-logo.png">
            <link rel="preconnect" href="https://fonts.googleapis.com">
            <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
            <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700&display=swap" rel="stylesheet">
            <style>
                * {
                    margin: 0;
                    padding: 0;
                    box-sizing: border-box;
                }
                
                body {
                    font-family: 'Inter', 'Segoe UI', system-ui, sans-serif;
                    background: linear-gradient(135deg, #1e1d3f 0%, #2d2b5c 55%, #19b3a3 100%);
                    display: flex;
                    justify-content: center;
                    align-items: center;
                    min-height: 100vh;
                    margin: 0;
                    padding: 20px;
                    color: #2c3e50;
                }
                
                .status-card {
                    background: linear-gradient(145deg, #ffffff, #f8fafc);
                    border-radius: 24px;
                    padding: 50px 40px;
                    box-shadow: 
                        0 25px 50px -12px rgba(0, 0, 0, 0.25),
                        0 0 0 1px rgba(255, 255, 255, 0.1) inset;
                    text-align: center;
                    max-width: 560px;
                    width: 100%;
                    position: relative;
                    overflow: hidden;
                }
                
                .status-card::before {
                    content: '';
                    position: absolute;
                    top: 0;
                    left: 0;
                    right: 0;
                    height: 6px;
                    background: linear-gradient(90deg, #1e1d3f, #19b3a3);
                }

                .status-header {
                    margin-bottom: 40px;
                    position: relative;
                }

                .logo {
                    display: block;
                    max-width: 260px;
                    width: 70%;
                    height: auto;
                    margin: 0 auto 30px;
                }
                
                .status-icon {
                    width: 80px;
                    height: 80px;
                    background: linear-gradient(135deg, #4CAF50, #45a049);
                    border-radius: 50%;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    margin: 0 auto 25px;
                    box-shadow: 0 10px 25px rgba(76, 175, 80, 0.3);
                    position: relative;
                    animation: float 3s ease-in-out infinite;
                }
                
                @keyframes float {
                    0%, 100% { transform: translateY(0px); }
                    50% { transform: translateY(-10px); }
                }
                
                .status-icon::after {
                    content: '✓';
                    color: white;
                    font-size: 36px;
                    font-weight: 700;
                }
                
                h1 {
                    color: #1e1d3f;
                    font-size: 2.4rem;
                    font-weight: 700;
                    margin-bottom: 10px;
                    letter-spacing: -0.5px;
                    background: linear-gradient(135deg, #1e1d3f, #2d2b5c);
                    -webkit-background-clip: text;
                    -webkit-text-fill-color: transparent;
                    background-clip: text;
                }
                
                .status-subtitle {
                    color: #4a4970;
                    font-size: 1.1rem;
                    font-weight: 500;
                    opacity: 0.9;
                    margin-bottom: 8px;
                }
                
                .status-badge {
                    display: inline-block;
                    background: linear-gradient(135deg, #4CAF50, #45a049);
                    color: white;
                    padding: 10px 24px;
                    border-radius: 50px;
                    font-weight: 600;
                    font-size: 1rem;
                    letter-spacing: 0.5px;
                    box-shadow: 0 5px 15px rgba(76, 175, 80, 0.2);
                    margin-top: 10px;
                    position: relative;
                    overflow: hidden;
                }
                
                .status-badge::after {
                    content: '';
                    position: absolute;
                    top: -50%;
                    left: -60%;
                    width: 20px;
                    height: 200%;
                    background: rgba(255, 255, 255, 0.3);
                    transform: rotate(30deg);
                    animation: shine 3s infinite;
                }
                
                @keyframes shine {
                    0% { left: -60%; }
                    100% { left: 120%; }
                }
                
                .info-grid {
                    display: grid;
                    grid-template-columns: repeat(2, 1fr);
                    gap: 20px;
                    text-align: left;
                    margin: 40px 0 30px;
                    background: #f8fafc;
                    padding: 30px;
                    border-radius: 16px;
                    border: 1px solid #e9ecef;
                }
                
                .info-item {
                    display: flex;
                    flex-direction: column;
                    gap: 6px;
                }
                
                .label {
                    font-weight: 600;
                    color: #4a4970;
                    font-size: 0.85rem;
                    text-transform: uppercase;
                    letter-spacing: 0.5px;
                    display: flex;
                    align-items: center;
                    gap: 8px;
                }
                
                .label::before {
                    content: '•';
                    color: #19b3a3;
                    font-size: 1.2rem;
                }
                
                .value {
                    color: #2c3e50;
                    font-size: 1.1rem;
                    font-weight: 500;
                    padding-left: 16px;
                }
                
                .value.highlight {
                    color: #1e1d3f;
                    font-weight: 600;
                }
                
                .uptime-value {
                    font-family: 'Monaco', 'Courier New', monospace;
                    background: linear-gradient(135deg, #f8fafc, #e9ecef);
                    padding: 8px 12px;
                    border-radius: 8px;
                    border: 1px solid #dee2e6;
                }
                
                .footer {
                    margin-top: 40px;
                    padding-top: 25px;
                    border-top: 1px solid #e9ecef;
                    color: #6b6a8c;
                    font-size: 0.9rem;
                    font-weight: 500;
                    letter-spacing: 0.3px;
                }
                
                .footer span {
                    color: #1e1d3f;
                    font-weight: 600;
                }
                
                .timestamp {
                    margin-top: 8px;
                    font-size: 0.85rem;
                    color: #adb5bd;
                    font-style: italic;
                }
                
                @media (max-width: 600px) {
                    .status-card {
                        padding: 40px 25px;
                    }
                    
                    .info-grid {
                        grid-template-columns: 1fr;
                        gap: 15px;
                        padding: 25px;
                    }
                    
                    h1 {
                        font-size: 2.2rem;
                    }
                }
            </style>
        </head>
        <body>
            <div class="status-card">
                <div class="status-header">
                    <img class="logo" src="/maestriatech-logo.png" alt="MaestriaTech">
                    <div class="status-icon"></div>
                    <h1>MaestriaTech API</h1>
                    <div class="status-subtitle">Status do Serviço</div>
                    <div class="status-badge">ONLINE & OPERACIONAL</div>
                </div>
                
                <div class="info-grid">
                    <div class="info-item">
                        <div class="label">Status do Sistema</div>
                        <div class="value highlight">100% Operacional</div>
                    </div>
                    <div class="info-item">
                        <div class="label">Ambiente</div>
                        <div class="value highlight">${process.env.NODE_ENV || 'development'}</div>
                    </div>
                    <div class="info-item">
                        <div class="label">Uptime</div>
                        <div class="value">
                            <div class="uptime-value">
                                ${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}
                            </div>
                        </div>
                    </div>
                    <div class="info-item">
                        <div class="label">Versão</div>
                        <div class="value">${process.env.npm_package_version || '1.0.0'}</div>
                    </div>
                    <div class="info-item">
                        <div class="label">Timestamp</div>
                        <div class="value">${new Date().toLocaleString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            dateStyle: 'medium',
            timeStyle: 'medium'
        })}</div>
                    </div>
                    <div class="info-item">
                        <div class="label">Node.js</div>
                        <div class="value">${process.version}</div>
                    </div>
                </div>
                
                <div class="footer">
                    <span>MaestriaTech API</span> | MaestriaTech © ${new Date().getFullYear()}
                    <div class="timestamp">
                        Última verificação: ${new Date().toLocaleTimeString('pt-BR')}
                    </div>
                </div>
            </div>
            
            <script>
                // Atualiza o uptime a cada segundo
                setInterval(() => {
                    const uptimeElement = document.querySelector('.uptime-value');
                    if (uptimeElement) {
                        let time = uptimeElement.textContent.split(':').map(Number);
                        time[2]++;
                        
                        if (time[2] >= 60) {
                            time[2] = 0;
                            time[1]++;
                        }
                        if (time[1] >= 60) {
                            time[1] = 0;
                            time[0]++;
                        }
                        
                        uptimeElement.textContent = 
                            time[0].toString().padStart(2, '0') + ':' +
                            time[1].toString().padStart(2, '0') + ':' +
                            time[2].toString().padStart(2, '0');
                    }
                }, 1000);
            </script>
        </body>
        </html>
        `;

        res.setHeader('Content-Type', 'text/html');
        return res.send(htmlResponse);
    }

    // Resposta JSON padrão para APIs/clients (Postman, SSH, etc)
    res.json({
        status: "success",
        data: {
            service: "MaestriaTech API",
            status: "online",
            uptime: process.uptime(),
            environment: process.env.NODE_ENV || "development",
            timestamp: new Date().toISOString(),
            version: process.env.npm_package_version || "1.0.0",
            node_version: process.version
        },
        message: "API está funcionando corretamente"
    });
};