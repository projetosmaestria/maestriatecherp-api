const cron = require('node-cron');
const openFinanceService = require('./open_finance_service');

const bancoEmpresa = require('../../utils/banco_empresa');

let cronJob = null;

async function sincronizar(empresa) {
    try {
        const resultado = await openFinanceService.sincronizarExtratosOpenFinance();
        console.log(`[Open Finance Cron] Sincronização programada concluída${empresa}:`, JSON.stringify(resultado));
    } catch (error) {
        console.error(`[Open Finance Cron] Erro durante a execução programada${empresa}:`, error);
    }
}

/**
 * Inicializa a cron que roda às 4h, 10h e 14h todos os dias no horário de Brasília.
 */
function iniciarCron() {
    if (cronJob) {
        console.log('[Open Finance Cron] Cron já inicializada anteriormente.');
        return cronJob;
    }

    // Expressão cron para executar às 04:00, 10:00 e 14:00 todos os dias:
    const cronSchedule = '0 4,10,14 * * *';

    console.log('[Open Finance Cron] Registrando rotina cron às 04:00, 10:00 e 14:00 (Horário de Brasília)...');

    cronJob = cron.schedule(
        cronSchedule,
        async () => {
            const dataHoraBrasilia = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
            console.log(`[Open Finance Cron] Executando sincronização programada de extratos em: ${dataHoraBrasilia}`);

            // Várias empresas na mesma API: uma de cada vez, cada uma no seu banco (ROTINAS_EMPRESAS)
            await bancoEmpresa.paraCadaEmpresa((empresa) => sincronizar(empresa ? ` (${empresa.prefixo})` : ''));
        },
        {
            scheduled: true,
            timezone: 'America/Sao_Paulo'
        }
    );

    console.log('[Open Finance Cron] Rotina cron ativada com sucesso.');
    return cronJob;
}

module.exports = {
    iniciarCron
};
