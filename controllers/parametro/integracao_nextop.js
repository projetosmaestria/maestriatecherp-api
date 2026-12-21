const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const nextopCampo = require('../../utils/nextop_campo');

/*
 * Parâmetros e Configurações > Integrações > Nextop (antes, só no SAX desktop: Cadastro/parâmetros de empresas >
 * Integrações > Nextop, uFrmParametroNextop.pas). A Nextop (Cash) monitora o caixa junto com as câmeras: o SAX PDV manda
 * a ela os eventos da venda e do caixa (sax-separacao, lib/pdv/nextop_pdv.dart), e a separação de pedido com leitor manda
 * os itens separados, no "caixa de pedidos".
 * Permissões: 1014 (Parâmetros das integrações) ou, na transição, 315. Só empresas liberadas ao usuário.
 *
 *   GET /empresa/:id/integracao_nextop    configuração da empresa, as estações do SAX PDV com o caixa da Nextop e os tipos
 *                                         de recebimento com a espécie da Nextop
 *   PUT /empresa/:id/integracao_nextop    grava (mesma tabela do desktop: principal.integracao_nextop, uma linha por empresa)
 *   GET /nextop/ativa                     { ativa }: alguma empresa liberada ao usuário tem a Nextop ligada (campos da integração
 *                                         nos cadastros base, como o "Espécie na Nextop" do tipo de recebimento)
 *
 * Não há "Testar conexão": o servidor da Nextop fica na rede da loja e só as estações chegam a ele (a ponte sax_nextop.exe
 * de cada estação avisa no PDV quando não conecta).
 */

const PERMISSOES = {
    consultar: ['1014.01', '315.01'],
    alterar: ['1014.03', '315.03'],
};
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const FUNCOES = { consultar: 'Consultar (1014.01)', alterar: 'Alterar (1014.03)' };

const P = () => bancoEmpresa.prefixo();
const PADRAO = { servidor: '127.0.0.1', porta: 8090 };

const LOG = {
    tabela: 'integracao_nextop',
    entidade: 'Integração Nextop',
    rotulos: {
        ativo: 'Integração ligada', servidor: 'Servidor', porta: 'Porta', integrar_pedido: 'Enviar a separação de pedidos com leitor',
        caixa_pedido: 'Caixa da Nextop dos pedidos',
    },
};

const texto = (v) => String(v ?? '').trim();
const semEstrutura = (e) => /ER_NO_SUCH_TABLE|ER_BAD_FIELD_ERROR|doesn't exist|Unknown column/i
    .test(`${(e && e.original && e.original.code) || ''} ${(e && e.message) || ''}`);

async function temPermissao(req, tipo) {
    for (const codigo of PERMISSOES[tipo]) {
        if (await helper.verificarPermissao(codigo, req.userId)) return true;
    }
    return false;
}

function semPermissao(res, acao, tipo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_1014} &gt; Marcar ${FUNCOES[tipo]}</small>`,
    });
}

const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const SEM_TABELA = 'Esta base ainda não tem a tabela da integração com a Nextop (ela é criada pelo MaestriaTech desktop). Atualize o MaestriaTech desktop ou peça ao suporte da MaestriaTech.';

async function empresaExiste(id, req) {
    if (!/^\d+$/.test(String(id))) return false;
    if (req && !(await filiais.liberada(req, Number(id)))) return false;
    return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}

const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });

async function linhaDaEmpresa(empresaId) {
    const [l] = await consultar(`SELECT ID, ATIVO, TRIM(SERVIDOR) SERVIDOR, PORTA, INTEGRAR_PEDIDO, CAIXA_PEDIDO_ID
        FROM ${P()}_principal.integracao_nextop WHERE EMPRESA_ID = :e ORDER BY ID LIMIT 1`, { e: Number(empresaId) });
    return l || null;
}

/** Estações do SAX PDV da empresa e o caixa da Nextop de cada uma (vazio sem o script do PDV). */
async function estacoes(empresaId) {
    try {
        const linhas = await consultar(`SELECT NOME, TRIM(DESCRICAO) DESCRICAO, NEXTOP_CAIXA, ATIVA, ULTIMO_CONTATO
            FROM ${P()}_principal.pdv_estacao WHERE FILIAL = :e ORDER BY NOME`, { e: Number(empresaId) });
        return linhas.map((l) => ({
            nome: texto(l.NOME), descricao: texto(l.DESCRICAO), caixa: Number(l.NEXTOP_CAIXA) || 0,
            ativa: texto(l.ATIVA).toUpperCase() !== 'N', ultimo_contato: l.ULTIMO_CONTATO || null,
        }));
    } catch (e) {
        if (semEstrutura(e)) return [];
        throw e;
    }
}

/** Tipos de recebimento da empresa (ou de todas) com a espécie da Nextop: confere o que vai para o monitoramento. */
async function tiposRecebimento(empresaId) {
    try {
        const linhas = await consultar(`SELECT CODIGO, TRIM(NOME) NOME, ESPECIE_PAGAMENTO_NEXTOP ESPECIE
            FROM ${P()}_financeiro.tip_rece WHERE ATIVO <> 'N' AND (FILIAL = :e OR COALESCE(FILIAL, 0) = 0) ORDER BY NOME`, { e: Number(empresaId) });
        return linhas.map((l) => ({
            codigo: Number(l.CODIGO), nome: texto(l.NOME), especie: texto(l.ESPECIE) || nextopCampo.PADRAO,
            especie_nome: nextopCampo.ESPECIES[texto(l.ESPECIE) || nextopCampo.PADRAO] || '',
        }));
    } catch (e) {
        if (semEstrutura(e)) return [];
        throw e;
    }
}

async function paraTela(empresaId) {
    const l = await linhaDaEmpresa(empresaId);
    const [est, tipos] = await Promise.all([estacoes(empresaId), tiposRecebimento(empresaId)]);
    return {
        empresa_id: Number(empresaId),
        configurado: !!l,
        ativo: l && texto(l.ATIVO) === 'S' ? 'S' : 'N',
        servidor: (l && texto(l.SERVIDOR)) || PADRAO.servidor,
        porta: (l && Number(l.PORTA)) || PADRAO.porta,
        integrar_pedido: l && texto(l.INTEGRAR_PEDIDO) === 'S' ? 'S' : 'N',
        caixa_pedido: (l && Number(l.CAIXA_PEDIDO_ID)) || 0,
        estacoes: est,
        tipos_recebimento: tipos,
        especies: Object.entries(nextopCampo.ESPECIES).map(([valor, nome]) => ({ valor, nome })),
    };
}

const paraLog = (t) => (t ? {
    ativo: t.ativo === 'S' ? 'Sim' : 'Não', servidor: t.servidor, porta: String(t.porta),
    integrar_pedido: t.integrar_pedido === 'S' ? 'Sim' : 'Não', caixa_pedido: t.caixa_pedido ? String(t.caixa_pedido) : '',
} : null);

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração com a Nextop', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(await paraTela(req.params.id));
    } catch (erro) {
        if (semEstrutura(erro)) return res.status(503).json({ message: SEM_TABELA });
        console.error('Erro em integracao_nextop.obter:', erro);
        res.status(500).json({ message: 'Erro ao consultar a integração com a Nextop.' });
    }
};

/** Confere o corpo: { dados, problemas }. Campos que não vêm mantêm o atual. */
function montarDados(corpo, atual) {
    const b = corpo || {};
    const valor = (campo) => (b[campo] !== undefined ? texto(b[campo]) : texto(atual[campo]));
    const problemas = [];
    const dados = {
        ativo: valor('ativo') === 'S' ? 'S' : 'N',
        servidor: valor('servidor') || PADRAO.servidor,
        porta: Number(valor('porta') || PADRAO.porta),
        integrar_pedido: valor('integrar_pedido') === 'S' ? 'S' : 'N',
        caixa_pedido: Number(valor('caixa_pedido') || 0),
    };
    if (dados.servidor.length > 100) problemas.push('Servidor aceita no máximo 100 caracteres');
    else if (!/^[A-Za-z0-9.\-_]+$/.test(dados.servidor)) problemas.push('Servidor: informe o IP (ex.: 192.168.0.10) ou o nome do computador da Nextop, sem http:// e sem a porta');
    if (!Number.isInteger(dados.porta) || dados.porta < 1 || dados.porta > 65535) problemas.push('Porta: informe um número de 1 a 65535 (a padrão da Nextop é 8090)');
    if (!Number.isInteger(dados.caixa_pedido) || dados.caixa_pedido < 0 || dados.caixa_pedido > 999) problemas.push('Caixa da Nextop dos pedidos: informe um número de 1 a 999');
    else if (dados.integrar_pedido === 'S' && !dados.caixa_pedido) problemas.push('Para integrar a separação de pedidos, informe o caixa da Nextop dos pedidos (1 a 999)');
    if (dados.integrar_pedido !== 'S') dados.caixa_pedido = 0;
    return { dados, problemas };
}

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração com a Nextop', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const antes = await paraTela(empresaId);
        const { dados, problemas } = montarDados(req.body, antes);
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        const valores = { empresaId: Number(empresaId), ...dados };
        const linha = await linhaDaEmpresa(empresaId);
        if (linha) {
            await db_principal.query(`UPDATE ${P()}_principal.integracao_nextop
                SET ATIVO = :ativo, SERVIDOR = :servidor, PORTA = :porta, INTEGRAR_PEDIDO = :integrar_pedido, CAIXA_PEDIDO_ID = :caixa_pedido
                WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...valores, id: linha.ID } });
        } else {
            await db_principal.query(`INSERT INTO ${P()}_principal.integracao_nextop (EMPRESA_ID, ATIVO, SERVIDOR, PORTA, INTEGRAR_PEDIDO, CAIXA_PEDIDO_ID)
                VALUES (:empresaId, :ativo, :servidor, :porta, :integrar_pedido, :caixa_pedido)`, { type: QueryTypes.INSERT, replacements: valores });
        }
        const depois = await paraTela(empresaId);
        await auditoria.registrar(req, {
            ...LOG, registroId: Number(empresaId), acao: linha ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linha ? paraLog(antes) : null, depois: paraLog(depois),
        });
        // Ligada na configuração conta como ativada na Loja de integrações (fica no menu Integrações)
        if (dados.ativo === 'S') {
            await require('./integracoes').registrarAtivacao(req, Number(empresaId), 'nextop')
                .catch((e) => console.error('Nextop: falha ao registrar a ativação na loja:', e.message));
        }
        res.json({ message: 'Integração com a Nextop salva.', data: depois });
    } catch (erro) {
        if (semEstrutura(erro)) return res.status(503).json({ message: SEM_TABELA });
        console.error('Erro em integracao_nextop.salvar:', erro);
        res.status(500).json({ message: 'Erro ao salvar a integração com a Nextop.' });
    }
};

module.exports.ativa = async function (req, res) {
    try {
        res.json({ ativa: await nextopCampo.integracaoAtiva(req) });
    } catch (erro) {
        console.error('Erro em integracao_nextop.ativa:', erro);
        res.json({ ativa: false });
    }
};

module.exports._teste = { montarDados, paraLog };
