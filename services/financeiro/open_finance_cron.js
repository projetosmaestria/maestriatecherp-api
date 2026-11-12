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

async function gerarProtocolosIniciais(empresa) {
    try {
        const resultado = await openFinanceService.gerarProtocolosContasVinculadas();
        if (resultado && Array.isArray(resultado.contas) && resultado.contas.length > 0) {
            console.log(`[Open Finance Cron] Geração automática de protocolos para contas já vinculadas${empresa}:`, JSON.stringify(resultado));
        }
    } catch (error) {
        console.error(`[Open Finance Cron] Erro ao gerar protocolos iniciais${empresa}:`, error);
    }
}

/**
 * Inicializa a cron que roda às 4h, 10h e 14h todos os dias no horário de Brasília
 * e garante em segundo plano o protocolo das contas que já estavam vinculadas.
 */
function iniciarCron() {
    if (cronJob) {
        console.log('[Open Finance Cron] Cron já inicializada anteriormente.');
        return cronJob;
    }

    // Garante automaticamente o protocolo das contas já vinculadas ao iniciar o serviço
    setImmediate(() => {
        bancoEmpresa.paraCadaEmpresa((empresa) => gerarProtocolosIniciais(empresa ? ` (${empresa.prefixo})` : ''))
            .catch((e) => console.error('[Open Finance Cron] Falha na verificação inicial de protocolos:', e));
    });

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
