const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const conciliadora = require('../../services/financeiro/conciliadora/cliente_http');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');

/*
 * Parâmetros e Configurações > Integrações > Conciliadora (cartões) (antes, card da aba Integrações do Parâm. da Empresa).
 * Permissões: 1014 (Parâmetros das integrações) ou, na transição, 315. Só empresas liberadas ao usuário.
 *
 *   GET  /empresa/:id/integracao_conciliadora                 configuração (token e senha nunca voltam)
 *   PUT  /empresa/:id/integracao_conciliadora                 grava (token/senha vazios mantêm os atuais)
 *   POST /empresa/:id/integracao_conciliadora/testar          testa a conexão (com os dados da tela ou os gravados)
 *   GET  /empresa/:id/integracao_conciliadora/prontidao       o que falta configurar para conciliar
 *   GET  /empresa/:id/integracao_conciliadora/meios_captura   lista da Conciliadora (combos do cartão)
 *   GET  /empresa/:id/integracao_conciliadora/produtos        lista da Conciliadora (combos do cartão)
 *
 * A tabela é a mesma do SAX desktop (${DB_PREFIX}_principal.integracao_conciliadora, uma linha por empresa).
 * O envio das vendas à Conciliadora continua no desktop: a integração automática e a senha só são guardadas.
 */

// Permissões: 1014 - Parâmetros das integrações (.01 Consultar, .03 Alterar, .06 Testar conexão). Na transição vale também
// a 315 - Cadastro/parâmetros de empresas (.01 para consultar, .03 para alterar e testar).
const PERMISSOES = {
    consultar: ['1014.01', '315.01'],
    alterar: ['1014.03', '315.03'],
    testar: ['1014.06', '315.03'],
};
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const FUNCOES = { consultar: 'Consultar (1014.01)', alterar: 'Alterar (1014.03)', testar: 'Testar conexão (1014.06)' };

const P = () => bancoEmpresa.prefixo();
const FINANCEIRO = () => `${P()}_financeiro`;

const LOG = {
    tabela: 'integracao_conciliadora',
    entidade: 'Integração Conciliadora',
    rotulos: {
        ativo: 'Integração ativa', url: 'URL', token: 'Token', senha: 'Senha', id_empresa: 'ID da empresa (RefoId)',
        estabelecimento: 'Estabelecimento', id_empresa_pix: 'ID da empresa PIX', estabelecimento_pix: 'Estabelecimento PIX',
        valor_margem: 'Margem de diferença aceita',
    },
};

// As tabelas do desktop são latin1: troca a pontuação tipográfica comum e o que não couber vira "?"
const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', ' ': ' ' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');
const texto = (v) => String(v ?? '').trim();

async function temPermissao(req, tipo) {
    for (const codigo of PERMISSOES[tipo]) {
        if (await helper.verificarPermissao(codigo, req.userId)) return true;
    }
    return false;
}

function semPermissao(res, acao, tipo = 'alterar') {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_1014} &gt; Marcar ${FUNCOES[tipo]}</small>`,
    });
}

const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';

// A empresa existe e está liberada ao usuário (Colaboradores > Liberação de filial; supervisor vê todas)
async function empresaExiste(id, req) {
    if (!/^\d+$/.test(String(id))) return false;
    if (req && !(await filiais.liberada(req, Number(id)))) return false;
    return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}

const dataHora = (v) => {
    if (!v) return null;
    const d = new Date(v);
    return isNaN(d) || d.getFullYear() < 1901 ? null : d;
};

/** Dados da tela (sem token nem senha). */
async function paraTela(empresaId) {
    const l = await conciliadora.linhaDaEmpresa(empresaId);
    const cols = await conciliadora.colunas();
    const [ultima] = await db_principal.query(`
        SELECT MAX(DATA_PROCESSAMENTO) AS processada, MAX(DATA_PAGAMENTO_FINAL) AS pagamento_final
          FROM ${P()}_principal.conciliacao_conciliadora
         WHERE EMPRESA_ID = :empresaId AND STATUS = 'PROCESSADO'
    `, { type: QueryTypes.SELECT, replacements: { empresaId: Number(empresaId) } });

    const base = {
        empresa_id: Number(empresaId),
        configurado: !!l,
        url_padrao: conciliadora.URL_PADRAO,
        ultima_conciliacao: dataHora(ultima && ultima.processada),
        ultimo_pagamento_conciliado: dataHora(ultima && ultima.pagamento_final),
        // Envio de vendas (desktop): só exibidos
        tem_integracao_automatica: cols.has('INTEGRACAO_AUTOMATICA'),
    };
    if (!l) {
        return {
            ...base, ativo: 'N', url: conciliadora.URL_PADRAO, acesso_configurado: false, acesso_envio_configurado: false,
            id_empresa: '', estabelecimento: '', id_empresa_pix: '', estabelecimento_pix: '', valor_margem: 0,
            integracao_automatica: 'N', data_ultima_integracao_automatica: null,
        };
    }
    return {
        ...base,
        ativo: l.ATIVO === 'S' ? 'S' : 'N',
        url: texto(l.URL) || conciliadora.URL_PADRAO,
        acesso_configurado: texto(l.TOKEN) !== '',
        acesso_envio_configurado: texto(l.SENHA) !== '',
        id_empresa: texto(l.ID_EMPRESA),
        estabelecimento: texto(l.ESTABELECIMENTO),
        id_empresa_pix: texto(l.ID_EMPRESA_PIX),
        estabelecimento_pix: texto(l.ESTABELECIMENTO_PIX),
        valor_margem: Number(l.VALOR_MARGEM) || 0,
        integracao_automatica: l.INTEGRACAO_AUTOMATICA === 'S' ? 'S' : 'N',
        data_ultima_integracao_automatica: dataHora(l.DATA_ULTIMA_INTEGRACAO_AUTOMATICA),
    };
}

// Para o log: token e senha nunca aparecem, só se estão configurados (ou "configurado"/"alterado" ao trocar)
function paraLog(t, novoToken = '', novaSenha = '') {
    if (!t) return null;
    const segredo = (configurado, novo) => novo || (configurado ? 'configurado' : '');
    return {
        ativo: t.ativo, url: t.url, id_empresa: t.id_empresa, estabelecimento: t.estabelecimento,
        id_empresa_pix: t.id_empresa_pix, estabelecimento_pix: t.estabelecimento_pix, valor_margem: Number(t.valor_margem).toFixed(2),
        token: segredo(t.acesso_configurado, novoToken), senha: segredo(t.acesso_envio_configurado, novaSenha),
    };
}

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração com a Conciliadora', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        res.json(await paraTela(req.params.id));
    } catch (erro) {
        console.error('Erro em integracao_conciliadora.obter:', erro);
        res.status(500).json({ message: 'Erro ao consultar a integração com a Conciliadora.' });
    }
};

/** Confere o corpo e devolve { dados, problemas } com os valores a gravar. */
function montarDados(corpo, atual) {
    const b = corpo || {};
    const valor = (campo) => (b[campo] !== undefined ? texto(b[campo]) : texto(atual ? atual[campo] : ''));
    const problemas = [];

    const dados = {
        ativo: valor('ativo') === 'S' ? 'S' : 'N',
        url: valor('url').replace(/\/+$/, '') || conciliadora.URL_PADRAO,
        id_empresa: valor('id_empresa'),
        estabelecimento: valor('estabelecimento'),
        id_empresa_pix: valor('id_empresa_pix'),
        estabelecimento_pix: valor('estabelecimento_pix'),
    };
    const margemTexto = b.valor_margem !== undefined ? String(b.valor_margem).replace(',', '.') : String(atual ? atual.valor_margem : 0);
    dados.valor_margem = margemTexto.trim() === '' ? 0 : Number(margemTexto);

    if (!/^https?:\/\/[^\s/]+/i.test(dados.url)) problemas.push('URL inválida (use o endereço completo, começando com https://)');
    if (dados.url.length > 255) problemas.push('URL aceita no máximo 255 caracteres');
    if (dados.id_empresa && !/^\d{1,20}$/.test(dados.id_empresa)) problemas.push('ID da empresa (RefoId) deve ter só números');
    if (dados.id_empresa_pix && !/^\d{1,20}$/.test(dados.id_empresa_pix)) problemas.push('ID da empresa PIX deve ter só números');
    if (!!dados.id_empresa_pix !== !!dados.estabelecimento_pix) problemas.push('Para o PIX, preencha o ID da empresa PIX e o estabelecimento PIX juntos');
    if (!Number.isFinite(dados.valor_margem) || dados.valor_margem < 0) problemas.push('Margem de diferença deve ser um valor igual ou maior que zero');
    if (dados.valor_margem > 9999999999999) problemas.push('Margem de diferença muito alta');

    // Token e senha: vazio mantém o atual
    const token = texto(b.token);
    const senha = texto(b.senha);
    if (token.length > 255) problemas.push('Token aceita no máximo 255 caracteres');
    if (senha.length > 255) problemas.push('Senha aceita no máximo 255 caracteres');

    if (dados.ativo === 'S') {
        if (!token && !(atual && atual.acesso_configurado)) problemas.push('Para ligar, informe o token da Conciliadora');
        if (!dados.id_empresa) problemas.push('Para ligar, informe o ID da empresa (RefoId)');
    }
    return { dados, token, senha, problemas };
}

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração com a Conciliadora', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const antes = await paraTela(empresaId);
        const { dados, token, senha, problemas } = montarDados(req.body, antes.configurado ? antes : null);
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        const valores = {
            empresaId: Number(empresaId), ativo: dados.ativo, url: paraLatin1(dados.url), idEmpresa: dados.id_empresa || null,
            estabelecimento: paraLatin1(dados.estabelecimento) || null, idEmpresaPix: dados.id_empresa_pix || null,
            estabelecimentoPix: paraLatin1(dados.estabelecimento_pix) || null, margem: dados.valor_margem,
            token: token || null, senha: senha || null,
        };
        const linha = await conciliadora.linhaDaEmpresa(empresaId);
        if (linha) {
            await db_principal.query(`
                UPDATE ${P()}_principal.integracao_conciliadora
                   SET ATIVO = :ativo, URL = :url, ID_EMPRESA = :idEmpresa, ESTABELECIMENTO = :estabelecimento,
                       ID_EMPRESA_PIX = :idEmpresaPix, ESTABELECIMENTO_PIX = :estabelecimentoPix, VALOR_MARGEM = :margem
                       ${token ? ', TOKEN = :token' : ''}${senha ? ', SENHA = :senha' : ''}
                 WHERE ID = :id
            `, { type: QueryTypes.UPDATE, replacements: { ...valores, id: linha.ID } });
        } else {
            await db_principal.query(`
                INSERT INTO ${P()}_principal.integracao_conciliadora
                       (EMPRESA_ID, ATIVO, URL, TOKEN, SENHA, ID_EMPRESA, ESTABELECIMENTO, ID_EMPRESA_PIX, ESTABELECIMENTO_PIX, VALOR_MARGEM)
                VALUES (:empresaId, :ativo, :url, :token, :senha, :idEmpresa, :estabelecimento, :idEmpresaPix, :estabelecimentoPix, :margem)
            `, { type: QueryTypes.INSERT, replacements: valores });
        }
        cacheListas().delete(String(empresaId));
        require('../financeiro/conciliacao_cartao').limparCacheEmpresa(empresaId);

        const depois = await paraTela(empresaId);
        await auditoria.registrar(req, {
            ...LOG, registroId: Number(empresaId), acao: linha ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linha ? paraLog(antes) : null,
            depois: paraLog(depois, token ? (antes.acesso_configurado ? 'alterado' : 'configurado') : '', senha ? (antes.acesso_envio_configurado ? 'alterada' : 'configurada') : ''),
        });
        // Ligada na configuração conta como ativada na Loja de integrações (fica no menu Integrações mesmo se desligada depois)
        if (dados.ativo === 'S') {
            await require('./integracoes').registrarAtivacao(req, Number(empresaId), 'conciliadora')
                .catch((e) => console.error('Conciliadora: falha ao registrar a ativação na loja:', e.message));
        }
        res.json({ message: 'Integração com a Conciliadora salva.', data: depois });
    } catch (erro) {
        console.error('Erro em integracao_conciliadora.salvar:', erro);
        res.status(500).json({ message: 'Erro ao salvar a integração com a Conciliadora.' });
    }
};

const isoData = (d) => {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/** Testa com o que está na tela (campos não informados usam o que está gravado). Só consulta. */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração com a Conciliadora', 'testar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const gravada = (await conciliadora.configuracao(empresaId)) || {};
        const b = req.body || {};
        const conf = {
            url: (texto(b.url) || gravada.url || conciliadora.URL_PADRAO).replace(/\/+$/, ''),
            token: texto(b.token) || gravada.token || '',
            refoId: b.id_empresa !== undefined ? texto(b.id_empresa) : gravada.refoId || '',
            estabelecimento: b.estabelecimento !== undefined ? texto(b.estabelecimento) : gravada.estabelecimento || '',
            refoIdPix: b.id_empresa_pix !== undefined ? texto(b.id_empresa_pix) : gravada.refoIdPix || '',
            estabelecimentoPix: b.estabelecimento_pix !== undefined ? texto(b.estabelecimento_pix) : gravada.estabelecimentoPix || '',
        };
        if (!/^https?:\/\/[^\s/]+/i.test(conf.url)) return res.json({ ok: false, etapa: 'url', motivo: 'URL inválida.' });
        if (!conf.token) return res.json({ ok: false, etapa: 'token', motivo: 'Informe o token da Conciliadora.' });

        const resultado = { ok: true, meios_captura: 0, pagamentos: null, pagamentos_pix: null, avisos: [] };
        try {
            resultado.meios_captura = (await conciliadora.meiosCaptura(conf)).length;
        } catch (erro) {
            return res.json({ ok: false, etapa: 'conexao', motivo: `Não foi possível conectar: ${erro.message}.` });
        }

        const fim = new Date();
        const inicio = new Date(fim.getTime() - 7 * 86400000);
        const periodo = { inicio: isoData(inicio), fim: isoData(fim), top: 1, contar: true };
        if (!conf.refoId) {
            resultado.avisos.push('Conectado, mas sem o ID da empresa (RefoId) não dá para consultar os pagamentos.');
        } else {
            try {
                resultado.pagamentos = (await conciliadora.consultarPagamentos(conf, periodo)).total;
            } catch (erro) {
                return res.json({ ...resultado, ok: false, etapa: 'pagamentos', motivo: `Conectado, mas a consulta de pagamentos falhou: ${erro.message}. Confira o ID da empresa e o estabelecimento.` });
            }
        }
        if (conf.refoIdPix) {
            try {
                resultado.pagamentos_pix = (await conciliadora.consultarPagamentos(conf, { ...periodo, pix: true })).total;
            } catch (erro) {
                resultado.avisos.push(`A consulta dos pagamentos PIX falhou: ${erro.message}. Confira o ID e o estabelecimento PIX.`);
            }
        }
        resultado.periodo = { inicio: periodo.inicio, fim: periodo.fim };
        res.json(resultado);
    } catch (erro) {
        console.error('Erro em integracao_conciliadora.testar:', erro);
        res.status(500).json({ message: 'Erro ao testar a integração com a Conciliadora.' });
    }
};

// Listas da Conciliadora (produtos e meios de captura) guardadas por 10 minutos por empresa
const cacheListas = bancoEmpresa.porEmpresa(() => new Map());
const VALIDADE_LISTAS_MS = 10 * 60 * 1000;

async function listaDaConciliadora(req, res, tipo) {
    const empresaId = String(req.params.id);
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await conciliadora.configuracao(empresaId);
        if (!conf || !conf.token) {
            return res.status(409).json({ message: 'A integração com a Conciliadora desta empresa ainda não tem token. Configure em Parâmetros e Configurações > Integrações > Conciliadora (cartões).' });
        }
        const cache = cacheListas().get(empresaId) || {};
        if (!cache[tipo] || cache[tipo].validade < Date.now()) {
            const itens = tipo === 'produtos' ? await conciliadora.produtos(conf) : await conciliadora.meiosCaptura(conf);
            cache[tipo] = { validade: Date.now() + VALIDADE_LISTAS_MS, itens };
            cacheListas().set(empresaId, cache);
        }
        const itens = cache[tipo].itens.map((i) => (tipo === 'produtos'
            ? { codigo: String(i.Codigo ?? ''), nome: texto(i.Nome), modalidade: texto(i.Modalidade) }
            : { codigo: String(i.Codigo ?? ''), nome: texto(i.Descricao) }));
        itens.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
        res.json({ total: itens.length, data: itens });
    } catch (erro) {
        if (erro instanceof conciliadora.ErroConciliadora) return res.status(502).json({ message: `Não foi possível buscar a lista na Conciliadora: ${erro.message}.` });
        console.error(`Erro em integracao_conciliadora.${tipo}:`, erro);
        res.status(500).json({ message: 'Erro ao buscar a lista na Conciliadora.' });
    }
}

module.exports.produtos = (req, res) => listaDaConciliadora(req, res, 'produtos');
module.exports.meiosCaptura = (req, res) => listaDaConciliadora(req, res, 'meios');

/**
 * O que falta para conciliar os cartões desta empresa (contas movimento da empresa).
 * As contas de taxa e de antecipação são as que o desktop exige antes de baixar.
 */
module.exports.prontidao = async function (req, res) {
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await paraTela(empresaId);
        const pendencias = [];
        if (!conf.configurado || conf.ativo !== 'S') pendencias.push({ tipo: 'integracao', texto: 'A integração está desligada.' });
        if (!conf.acesso_configurado) pendencias.push({ tipo: 'integracao', texto: 'Falta o token da Conciliadora.' });
        if (!conf.id_empresa) pendencias.push({ tipo: 'integracao', texto: 'Falta o ID da empresa (RefoId).' });

        const [colunasBase] = await db_principal.query(`
            SELECT SUM(TABLE_NAME = 'ct_mvto') AS conta, SUM(TABLE_NAME = 'ct_cartao') AS cartao FROM information_schema.COLUMNS
             WHERE TABLE_SCHEMA = :banco AND COLUMN_NAME IN ('PLANO_ANTECIPA_CONCILIADORA_ID', 'MEIO_CAPTURA_CONCILIADORA_ID')
        `, { type: QueryTypes.SELECT, replacements: { banco: FINANCEIRO() } });
        if (!(Number(colunasBase.conta) && Number(colunasBase.cartao))) {
            pendencias.push({ tipo: 'base', texto: 'Esta base ainda não tem os campos da Conciliadora nas contas movimento e nos cartões (atualize o MaestriaTech desktop).' });
            return res.json({ pronta: false, contas_integrando: 0, pendencias });
        }

        const contas = await db_principal.query(`
            SELECT m.CODIGO AS codigo, m.NOME AS nome,
                   IFNULL(m.FORNECEDOR_CONCILIADORA_ID, 0) AS fornecedor, IFNULL(m.PLANO_FINANCEIR_CONCILIADORA_ID, 0) AS plano,
                   IFNULL(m.TIPO_PAGAMENTO_CONCILIADORA_ID, 0) AS tipo_pagamento, IFNULL(m.PLANO_ANTECIPA_CONCILIADORA_ID, 0) AS plano_antecipacao,
                   SUM(c.INTEGRAR_CONCILIADORA = 'S') AS integrando,
                   SUM(c.INTEGRAR_CONCILIADORA = 'S' AND (IFNULL(c.PRODUTO_CONCILIADORA_ID, '') = '' OR IFNULL(c.MEIO_CAPTURA_CONCILIADORA_ID, '') = '')) AS sem_produto_meio
              FROM ${FINANCEIRO()}.ct_mvto m
              JOIN ${FINANCEIRO()}.ct_cartao c ON c.CONTA = m.CODIGO AND IFNULL(c.ATIVO, 'S') = 'S'
             WHERE m.FILIAL = :empresaId AND m.ATIVA = 'S'
             GROUP BY m.CODIGO, m.NOME
             ORDER BY m.NOME
        `, { type: QueryTypes.SELECT, replacements: { empresaId: Number(empresaId) } });

        const integrando = contas.filter((c) => Number(c.integrando) > 0);
        if (!contas.length) {
            pendencias.push({ tipo: 'cartoes', texto: 'Nenhuma conta movimento ativa desta empresa tem cartões cadastrados.' });
        } else if (!integrando.length) {
            pendencias.push({ tipo: 'cartoes', texto: 'Nenhum cartão está marcado para integrar com a Conciliadora (na conta movimento, seção "Conciliadora").' });
        }
        for (const c of integrando) {
            const faltaTaxa = [c.fornecedor > 0 ? '' : 'fornecedor', c.plano > 0 ? '' : 'plano financeiro', c.tipo_pagamento > 0 ? '' : 'tipo de pagamento'].filter(Boolean);
            if (faltaTaxa.length) pendencias.push({ tipo: 'taxa', conta: c.codigo, texto: `Conta ${c.codigo} - ${texto(c.nome)}: falta ${faltaTaxa.join(', ')} da taxa.` });
            if (!(c.plano_antecipacao > 0)) pendencias.push({ tipo: 'antecipacao', conta: c.codigo, texto: `Conta ${c.codigo} - ${texto(c.nome)}: falta o plano financeiro da antecipação.` });
            if (Number(c.sem_produto_meio) > 0) {
                pendencias.push({ tipo: 'cartao', conta: c.codigo, texto: `Conta ${c.codigo} - ${texto(c.nome)}: ${c.sem_produto_meio} cartão(ões) marcado(s) para integrar sem produto ou meio de captura.` });
            }
        }
        // Títulos de cartão em aberto sem plano financeiro: o desktop (e a baixa da web) recusam conciliá-los
        if (integrando.length) {
            const semPlano = await db_principal.query(`
                SELECT DISTINCT cr.DOCUMENTO AS documento
                  FROM ${FINANCEIRO()}.cartao_mvtos cm
                  JOIN ${FINANCEIRO()}.contas_cartoes cc ON cc.CARTAO = cm.CODIGO
                  JOIN ${FINANCEIRO()}.ct_receb cr ON cr.CODIGO = cc.CT_RECEB
                 WHERE cm.CONTA IN (:contas) AND cm.BAIXADO = 'N' AND IFNULL(cr.CENTRO_CUSTO, 0) = 0
            `, { type: QueryTypes.SELECT, replacements: { contas: integrando.map((c) => c.codigo) } });
            if (semPlano.length) {
                const exemplos = semPlano.slice(0, 5).map((t) => texto(t.documento) || 'sem documento').join(', ');
                pendencias.push({
                    tipo: 'titulos',
                    texto: `${semPlano.length} título(s) de cartão em aberto sem plano financeiro (ex.: ${exemplos}${semPlano.length > 5 ? '…' : ''}). Informe o plano nas contas a receber para poder conciliar.`,
                });
            }
        }
        res.json({ pronta: pendencias.length === 0, contas_integrando: integrando.length, pendencias });
    } catch (erro) {
        console.error('Erro em integracao_conciliadora.prontidao:', erro);
        res.status(500).json({ message: 'Erro ao conferir o que falta configurar.' });
    }
};
