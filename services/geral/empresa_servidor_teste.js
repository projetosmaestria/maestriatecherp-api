const mysql = require('mysql2/promise');

/*
 * Servidor de teste (DB_LOCAL_HOST, só em desenvolvimento): um MySQL com os bancos de teste de vários clientes
 * (<prefixo>_principal, _publico...). A Xkey nem sempre devolve um prefixo que exista nele: empresa sem prefixo ou
 * IP cadastrados, cliente com servidor próprio (prefixo "0"), banco de teste com outro nome, ou a Xkey recusando
 * por excesso de consultas. Aqui a empresa é procurada pelo CNPJ nas filiais (<prefixo>_principal.empresas) de
 * todos os bancos do servidor, para o login (inclusive o Acesso restrito) entrar no banco de teste dela.
 *
 * O índice (CNPJ -> prefixos) é montado na primeira consulta e guardado por 10 minutos; um CNPJ não encontrado
 * remonta o índice se ele tiver mais de 1 minuto (banco de teste restaurado há pouco).
 */

const CACHE_MS = 10 * 60 * 1000;
const RECARREGAR_MS = 60 * 1000;
let indice = null;
let carregando = null;

const ativo = () => !!process.env.DB_LOCAL_HOST;
const normalizarCnpj = (valor) => String(valor || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const BANCO_PRINCIPAL = /^([A-Za-z0-9_]{1,40})_principal$/;

async function montarIndice() {
    const conexao = await mysql.createConnection({
        host: process.env.DB_LOCAL_HOST,
        port: Number(process.env.DB_PORT) || 3306,
        user: process.env.DB_USER,
        password: process.env.DB_PASSWORD,
        connectTimeout: 8000,
    });
    try {
        const [bancos] = await conexao.query("SHOW DATABASES LIKE '%\\_principal'");
        const prefixos = new Set();
        bancos.forEach((linha) => {
            const nome = BANCO_PRINCIPAL.exec(String(Object.values(linha)[0] || ''));
            if (nome) prefixos.add(nome[1]);
        });

        const porCnpj = new Map();
        for (const prefixo of [...prefixos].sort()) {
            let filiais = [];
            try {
                [filiais] = await conexao.query(`SELECT CNPJ AS cnpj FROM \`${prefixo}_principal\`.empresas`);
            } catch (erro) {
                continue; // banco sem a tabela de filiais (ou com outra estrutura): fica de fora da busca pelo CNPJ
            }
            filiais.forEach(({ cnpj }) => {
                const chave = normalizarCnpj(cnpj);
                if (chave.length !== 14) return;
                const lista = porCnpj.get(chave) || [];
                if (!lista.includes(prefixo)) lista.push(prefixo);
                porCnpj.set(chave, lista);
            });
        }
        return { prefixos, porCnpj, montado: Date.now() };
    } finally {
        await conexao.end().catch(() => {});
    }
}

async function lerIndice({ recarregar = false } = {}) {
    if (!recarregar && indice && indice.montado + CACHE_MS > Date.now()) return indice;
    if (!carregando) {
        carregando = montarIndice()
            .then((novo) => { indice = novo; return novo; })
            .finally(() => { carregando = null; });
    }
    return carregando;
}

/**
 * Prefixo do banco da empresa no servidor de teste: o da Xkey (sugerido) quando existe lá; senão, o do banco cujas
 * filiais têm o CNPJ (com mais de um, prefere o que começa pelo prefixo da Xkey; depois, a ordem alfabética).
 * Devolve null quando o CNPJ não está em nenhum banco do servidor. Servidor de teste fora do ar: devolve o
 * sugerido, como antes (a conexão da empresa dá o erro de sempre).
 */
async function localizarPrefixo(cnpj, sugerido) {
    if (!ativo()) return sugerido || null;
    const chave = normalizarCnpj(cnpj);
    let atual;
    try {
        atual = await lerIndice();
        if (sugerido && atual.prefixos.has(sugerido)) return sugerido;
        if (!atual.porCnpj.has(chave) && atual.montado + RECARREGAR_MS < Date.now()) {
            atual = await lerIndice({ recarregar: true });
            if (sugerido && atual.prefixos.has(sugerido)) return sugerido;
        }
    } catch (erro) {
        console.error(`[Empresa] Servidor de teste ${process.env.DB_LOCAL_HOST} fora do ar: ${erro.message}`);
        return sugerido || null;
    }

    const candidatos = atual.porCnpj.get(chave) || [];
    if (!candidatos.length) return null;
    const preferido = sugerido ? candidatos.find((p) => p.toLowerCase().startsWith(String(sugerido).toLowerCase())) : null;
    const escolhido = preferido || candidatos[0];
    if (candidatos.length > 1) {
        console.warn(`[Empresa] Servidor de teste: CNPJ ${chave} em ${candidatos.join(', ')}; usando ${escolhido}`);
    }
    return escolhido;
}

/** Só para os testes */
function limparIndice() {
    indice = null;
    carregando = null;
}

module.exports = { ativo, localizarPrefixo, limparIndice };
