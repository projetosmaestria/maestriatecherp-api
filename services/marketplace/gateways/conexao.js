const { QueryTypes } = require('sequelize');
const config = require('./config');
const cliente = require('./cliente');
const contas = require('../mercado_livre/contas');
const relatorio = require('../mercado_livre/relatorio_liberacoes');

/*
 * Conciliação marketplace — ligação da conta do Pagar.me ou do Mercado Pago pela chave da API.
 *
 *   await conexao.temCredencialDesktop({ empresaId, plataforma })    // true/false; o valor nunca sai daqui
 *   await conexao.conectar({ empresaId, plataforma, apelido, token | usarDesktop, recebedor, usuarioId })
 *       → { id, novo, antes, avisos }
 *
 * A chave é conferida numa consulta ao próprio serviço antes de gravar. Conectar de novo a mesma conta troca a chave.
 * As tabelas do desktop (integracao_pagarme e integracao_mercadopago) só são lidas.
 */

const { ErroGateway } = cliente;

async function credencialDesktop({ empresaId, plataforma }) {
    const { tabela, coluna } = config.PLATAFORMAS[plataforma];
    const db = require('../../../databases/sq_principal');
    const banco = `${require('../../../utils/banco_empresa').prefixo()}_principal`;
    const [l] = await db.query(`SELECT TRIM(${coluna}) AS valor FROM ${banco}.${tabela} WHERE EMPRESA_ID = :e AND TRIM(IFNULL(${coluna}, '')) <> '' ORDER BY ID DESC LIMIT 1`,
        { type: QueryTypes.SELECT, replacements: { e: Number(empresaId) || 0 } }).catch(() => []); // base sem a tabela
    return (l && l.valor) || '';
}

const temCredencialDesktop = async (o) => !!(await credencialDesktop(o));

/** Confere o formato da chave (função pura). Devolve a mensagem do problema ou ''. */
function problemaDaChave(plataforma, valor) {
    const t = String(valor || '').trim();
    if (!t) return plataforma === 'PAGAR.ME' ? 'Informe a chave secreta do Pagar.me.' : 'Informe o access token do Mercado Pago.';
    if (/\s/.test(t) || t.length > 300) return 'A chave não pode ter espaços nem passar de 300 caracteres.';
    if (plataforma === 'PAGAR.ME') {
        if (/^pk_/i.test(t)) return 'Esta é a chave pública (pk_). Informe a chave secreta, que começa com sk_.';
        if (!/^sk_/i.test(t)) return 'A chave secreta do Pagar.me começa com sk_.';
    } else if (/^(APP_USR|TEST)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) {
        return 'Esta é a public key. Informe o access token da mesma tela.';
    } else if (!/^(APP_USR|TEST)-/i.test(t)) return 'O access token do Mercado Pago começa com APP_USR-.';
    return '';
}

async function identificarPagarme(chave, recebedor) {
    const lista = await cliente.recebedores(chave);
    if (!lista.length) throw new ErroGateway('Esta conta do Pagar.me não tem nenhum recebedor, então não há recebimentos para buscar. Confira se a chave é da conta certa.');
    const escolhido = recebedor ? lista.find((x) => x.id === recebedor) : (lista.length === 1 ? lista[0] : null);
    if (recebedor && !escolhido) throw new ErroGateway('O recebedor escolhido não é desta conta do Pagar.me.');
    if (!escolhido) {
        throw new ErroGateway('Esta conta do Pagar.me tem mais de um recebedor: escolha o da empresa.', 409, 'recebedores', { codigo: 'recebedores', recebedores: lista });
    }
    return { id: escolhido.id, apelido: escolhido.nome };
}

async function conectar({ empresaId, plataforma, apelido = '', token = '', usarDesktop = false, recebedor = '', usuarioId = 0 }) {
    const c = cliente.exigirConfigurado(plataforma);
    const valor = usarDesktop ? await credencialDesktop({ empresaId, plataforma }) : String(token || '').trim();
    if (usarDesktop && !valor) throw new ErroGateway(`Não há credencial do ${c.nome} gravada no MaestriaTech desktop para esta empresa.`, 404);
    const problema = problemaDaChave(plataforma, valor);
    if (problema) throw new ErroGateway(problema);

    const avisos = [];
    let externo;
    if (plataforma === 'PAGAR.ME') {
        externo = await identificarPagarme(valor, String(recebedor || '').trim());
        if (/^sk_test_/i.test(valor)) avisos.push('A chave é do ambiente de testes (sk_test_): os recebimentos de verdade não aparecem.');
    } else {
        externo = await cliente.contaMercadoPago(valor);
        if (/^TEST-/i.test(valor)) avisos.push('O access token é de testes (TEST-): os recebimentos de verdade não aparecem.');
    }
    if (!externo.id || externo.id.length > 30) throw new ErroGateway(`O ${c.nome} não informou qual é a conta desta chave.`, 502);
    if (plataforma === 'MERCADO_PAGO') await contas.conferirMesmaConta(externo.id, plataforma);

    const r = await contas.gravarConexao({ plataforma, empresaId, apelido, token: { acesso: valor, renovacao: '', expiraEm: null, escopos: '' }, externo, usuarioId });
    if (plataforma === 'MERCADO_PAGO') {
        try {
            await relatorio.configurar(valor, { rede: cliente.REDE });
            await contas.marcar(r.id, { RELATORIO_CONFIGURADO: 'S' });
        } catch (erro) {
            avisos.push(`A conta foi conectada, mas o relatório de liberações não pôde ser configurado: ${cliente.traduzir(erro, plataforma).message}`);
        }
    }
    return { ...r, avisos };
}

module.exports = { conectar, temCredencialDesktop, problemaDaChave };
