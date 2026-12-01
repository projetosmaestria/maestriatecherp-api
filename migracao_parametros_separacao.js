require('dotenv').config();
const db = require('./databases/sq_principal');

async function migrate() {
    try {
        const [cols] = await db.query('SHOW COLUMNS FROM empresa_parametros');
        const colNames = cols.map(c => c.Field);
        
        if (!colNames.includes('status_iniciar_separacao')) {
            await db.query('ALTER TABLE empresa_parametros ADD COLUMN status_iniciar_separacao INT NULL AFTER nomenclatura_caixa');
            console.log('Adicionada coluna status_iniciar_separacao');
        } else {
            console.log('Coluna status_iniciar_separacao já existe');
        }

        if (!colNames.includes('status_finalizar_separacao')) {
            await db.query('ALTER TABLE empresa_parametros ADD COLUMN status_finalizar_separacao INT NULL AFTER status_iniciar_separacao');
            console.log('Adicionada coluna status_finalizar_separacao');
        } else {
            console.log('Coluna status_finalizar_separacao já existe');
        }

        await db.query(`
            CREATE TABLE IF NOT EXISTS empresa_param_status_separacao (
                id INT NOT NULL AUTO_INCREMENT,
                empresa_id INT NOT NULL,
                status_id INT NOT NULL,
                data_cadastro DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uk_empresa_status (empresa_id, status_id),
                KEY idx_empresa_id (empresa_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
        `);
        console.log('Tabela empresa_param_status_separacao verificada/criada com sucesso');

        process.exit(0);
    } catch(err) {
        console.error('Erro na migração:', err);
        process.exit(1);
    }
}

migrate();
