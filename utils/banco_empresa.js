const contexto = require('./contexto_requisicao');

/*
 * Empresa (cliente) da requisição em andamento: define em qual conjunto de bancos
 * (${prefixo}_principal, _publico, _financeiro, _producao, _xlog) a API consulta.
 *
 * Padrão (várias empresas): a empresa vem do JWT ou do CNPJ informado (middleware identificar_empresa);
 * sem ela, nada é consultado (ErroSemEmpresa). Com MULTI_EMPRESA=N (banco único, legado) vale o banco do .env
 * (DB_HOST/DB_PREFIX), como na instalação de um cliente só.
 *
 *   bancoEmpresa.prefixo()            // 'rjtubos' -> use em SQL: `${bancoEmpresa.prefixo()}_publico.tabela`
 *   bancoEmpresa.config('PASTA_SAX')  // EMPRESA_RJTUBOS_PASTA_SAX do .env, senão PASTA_SAX
 *   const cache = bancoEmpresa.porEmpresa(() => ({}))  // cache() devolve o objeto da empresa atual
 */

class ErroSemEmpresa extends Error {
    constructor() {
        super('Empresa não identificada. Faça login novamente.');
        this.status = 401;
    }
}

// Várias empresas é o padrão; banco único só com MULTI_EMPRESA=N (legado, usado pelo demo)
const multiEmpresa = () => process.env.MULTI_EMPRESA !== 'N';

function empresaPadrao() {
    return { cnpj: null, prefixo: process.env.DB_PREFIX, ip: process.env.DB_HOST, padrao: true };
}

function atual() {
    const dados = contexto.atual();
    if (dados && dados.empresa) return dados.empresa;
    if (!multiEmpresa()) return empresaPadrao();
    throw new ErroSemEmpresa();
}

const prefixo = () => atual().prefixo;

function config(nome) {
    const proprio = process.env[`EMPRESA_${String(prefixo()).toUpperCase()}_${nome}`];
    return proprio !== undefined ? proprio : process.env[nome];
}

// Nome do banco com crase para SQL, calculado a cada uso (serve em constante no topo do arquivo):
//   const PUBLICO = bancoEmpresa.banco('publico');  `SELECT ... FROM ${PUBLICO}.cad_forn`
function banco(sufixo) {
    const nome = () => '`' + prefixo() + '_' + sufixo + '`';
    return { [Symbol.toPrimitive]: nome, toString: nome, toJSON: nome };
}

const chave = (empresa = atual()) => `${empresa.ip}|${empresa.prefixo}`;

// Cache em memória separado por empresa (colunas de tabela, listas de parâmetros...)
function porEmpresa(criar) {
    const mapa = new Map();
    return () => {
        const k = chave();
        if (!mapa.has(k)) mapa.set(k, criar());
        return mapa.get(k);
    };
}

/**
 * Rotina fora de requisição (cron): com uma empresa roda uma vez; com várias, uma vez para cada CNPJ de
 * ROTINAS_EMPRESAS (separados por vírgula), cada uma no banco dela. Erro numa empresa não impede as outras.
 * Devolve a lista com o resultado de cada execução.
 */
async function paraCadaEmpresa(rotina, { cnpjsExtras = [] } = {}) {
    if (!multiEmpresa()) return [await rotina(null)];
    const empresas = require('../services/geral/empresa_cnpj');
    // cnpjsExtras: empresas que a própria rotina sabe que precisam dela (ex.: as com Open Finance), além de ROTINAS_EMPRESAS
    const cnpjs = [...new Set([...String(process.env.ROTINAS_EMPRESAS || '').split(','), ...cnpjsExtras]
        .map((c) => empresas.normalizarCnpj(c)).filter(Boolean))];
    const resultados = [];
    for (const cnpj of cnpjs) {
        try {
            const empresa = await empresas.localizar(cnpj);
            resultados.push(await new Promise((ok, falha) => contexto.executar({ empresa }, () => rotina(empresa).then(ok, falha))));
        } catch (erro) {
            console.error(`[Rotina] Empresa ${cnpj} ignorada:`, erro.message || erro);
        }
    }
    return resultados;
}

module.exports = { ErroSemEmpresa, multiEmpresa, empresaPadrao, atual, prefixo, config, banco, chave, porEmpresa, paraCadaEmpresa };
