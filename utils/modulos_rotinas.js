const instalados = require('./modulos_instalados');

/*
 * Rotinas agendadas dos módulos contratados à parte (instalados ao lado da API, ver utils/modulos_instalados.js).
 * O módulo declara no api/modulo.js:
 *
 *   rotinas: [{
 *     nome: 'fila',                    // nome da rotina (log e trava de execução)
 *     quando: '*\/30 * * * * *',       // expressão do node-cron (aceita segundos)
 *     trava: 'EXEMPLO_AGENDADO',       // variável do servidor que liga a rotina (=S); padrão <NOME>_AGENDADO
 *     executar: async ({ modulo }) => {},   // roda uma vez para cada empresa (banco), no contexto dela
 *   }]
 *
 * Regras, iguais às das integrações da API (ProJuris, XKEYchat):
 *   - só liga com a variável da trava = S no ambiente do servidor e nunca com demo/sem-cron.js (SAX_SEM_CRON), que
 *     também troca o node-cron por um que não agenda nada: a API de desenvolvimento e o demo não disparam nada sozinhos;
 *   - roda em cada empresa da API (bancoEmpresa.paraCadaEmpresa), só nas que têm a licença do módulo;
 *   - uma execução por vez de cada rotina neste servidor (a seguinte é pulada enquanto a anterior não termina);
 *   - erro numa empresa vai para o log e não impede as outras.
 */

let tarefas = [];
const ocupadas = new Set();

const travaDe = (modulo, rotina) => String(rotina.trava || `${modulo.nome.toUpperCase()}_AGENDADO`);

/** A rotina pode ser ligada neste servidor? */
function ligada(modulo, rotina) {
    return process.env[travaDe(modulo, rotina)] === 'S' && !process.env.SAX_SEM_CRON;
}

/** Rotinas válidas declaradas pelos módulos instalados: [{ modulo, rotina }]. */
function declaradas() {
    const lista = [];
    for (const modulo of instalados.listar()) {
        const rotinas = typeof modulo.rotinas === 'function' ? modulo.rotinas() : modulo.rotinas;
        for (const rotina of Array.isArray(rotinas) ? rotinas : []) {
            if (!rotina || !rotina.nome || !rotina.quando || typeof rotina.executar !== 'function') {
                console.error(`[Módulos] Rotina inválida em ${modulo.nome} (informe nome, quando e executar).`);
                continue;
            }
            lista.push({ modulo, rotina });
        }
    }
    return lista;
}

/**
 * Executa a rotina em todas as empresas com a licença do módulo. Devolve { pulada } quando a execução anterior ainda
 * não terminou, ou { empresas: n } com quantas rodaram.
 */
async function executar(modulo, rotina) {
    const chave = `${modulo.nome}:${rotina.nome}`;
    if (ocupadas.has(chave)) return { pulada: true };
    ocupadas.add(chave);
    let empresas = 0;
    try {
        const bancoEmpresa = require('./banco_empresa');
        const licenca = require('./modulos_cliente');
        await bancoEmpresa.paraCadaEmpresa(async () => {
            try {
                if (!(await licenca.licenciado(modulo.nome))) return;
                empresas += 1;
                await rotina.executar({ modulo });
            } catch (erro) {
                console.error(`[Módulos] ${chave}:`, erro && erro.message ? erro.message : erro);
            }
        });
    } finally {
        ocupadas.delete(chave);
    }
    return { empresas };
}

/** Liga as rotinas dos módulos (app.js). As que não têm a trava ligada ficam de fora (com o aviso no log). */
function iniciarRotinas() {
    if (tarefas.length) return tarefas;
    const cron = require('node-cron');
    for (const { modulo, rotina } of declaradas()) {
        if (!ligada(modulo, rotina)) continue;
        try {
            tarefas.push(cron.schedule(rotina.quando, () => executar(modulo, rotina).catch((erro) => console.error(`[Módulos] ${modulo.nome}:${rotina.nome}:`, erro && erro.message)),
                { scheduled: true, timezone: 'America/Sao_Paulo' }));
            console.log(`[Módulos] Rotina ${modulo.nome}:${rotina.nome} ligada (${rotina.quando})`);
        } catch (erro) {
            console.error(`[Módulos] Rotina ${modulo.nome}:${rotina.nome} não ligada:`, erro && erro.message ? erro.message : erro);
        }
    }
    return tarefas;
}

/** Desliga as rotinas (testes). */
function pararRotinas() {
    for (const t of tarefas) { try { t.stop(); } catch (e) { /* já parada */ } }
    tarefas = [];
}

module.exports = { iniciarRotinas, pararRotinas, executar, ligada, declaradas, travaDe };
