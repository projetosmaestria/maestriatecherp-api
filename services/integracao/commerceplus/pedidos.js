const { QueryTypes } = require('sequelize');
const conversao = require('./conversao');
const pagamento = require('./pagamento');

/*
 * Commerceplus — importação dos pedidos da loja (docs/integracao_commerceplus/). Mesmo desenho da SIS eCommerce e da Loja
 * Integrada, com as regras do desktop (uIntegracaoCommerceplus.pas) e os defeitos dele corrigidos (levantamento, seção 5).
 *
 * Leitura (as consultas do desktop, até a página vir vazia): GET /v1/pedidos?status=aprovado&situacao=aguardando,
 * ?status=aprovado&situacao=preparando e, com os orçamentos ligados, ?status=aguardando. A loja não filtra por data: os
 * pedidos que continuam na consulta voltam a cada leitura — os que já entraram são pulados sem gravar nada (mesmo status
 * da última leitura), e pedido com erro NÃO trava os demais (novas tentativas em 5, 15, 60 e 240 minutos, até 5).
 *
 * Controle: cada pedido lido vira uma linha de principal.pedido_commerceplus (única por empresa + idpedido), ligada ao
 * cad_orca por PEDIDO_ID. Pedido que o DESKTOP já importou (cad_orca com COMMERCEPLUS = 'S' e ID_INTERNA = idpedido, na
 * empresa da integração ou na filial 0, que é como ele gravava, e do mesmo CPF/CNPJ) é adotado: a linha passa a apontar
 * para ele e nada é gravado de novo.
 *   SITUACAO  P aguardando · I importado · E com erro (não gravado) · G descartado pelo usuário
 *
 * Situação (decisão 5): aprovado → AI; aguardando pagamento → EA; orçamento importado que a loja aprova → AI, se não foi
 * faturado nem alterado no SAX.
 *
 * Ligações (decisão 10): transportadora (cad_forn.COMMERCEPLUS_ID = tipofrete) e intermediador (fornecedor pelo CNPJ, ou
 * fornecedor_marketplaces_ids com o canal ou o CNPJ do emitente). Sem a ligação o pedido espera na lista com o motivo; o
 * usuário liga ali mesmo e o pedido é reprocessado (ligacoes.js).
 *
 * Cancelados na loja (decisão 13): saem das consultas, então os importados ainda não faturados que sumiram são
 * consultados um a um (até CANCELADOS_POR_RODADA por leitura, cada um a cada 6 horas, nos últimos 30 dias). O cancelamento
 * só vira aviso: nada é cancelado no SAX.
 *
 * Gravação: as peças da gravação única do pedido (controllers/vendas/pedido_venda_gravacao.js `interno`) numa transação:
 * cad_orca + pro_orca + par_orca, impostos, códigos conferidos, auditoria. Campos próprios, como o desktop: COMMERCEPLUS e
 * MARKETPLACE = 'S', MARKETPLACE_INTERMEDIADOR_ID e INTERMEDIADOR_PAGAMENTO_ID.
 */

const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const SITUACOES = { P: 'Aguardando', I: 'Importado', E: 'Com erro', G: 'Descartado' };
const MARKETPLACE = 'COMMERCEPLUS';
const CANCELADOS_POR_RODADA = 20;
// As consultas do desktop. Os pedidos vêm antes dos orçamentos: o que aparecer nos dois fica como pedido.
const CONSULTAS = [
    { tipo: 'pedidos', nome: 'pedidos aprovados', situacao: 'pago', query: { status: 'aprovado', situacao: 'aguardando' } },
    { tipo: 'pedidos', nome: 'pedidos em preparação', situacao: 'pago', query: { status: 'aprovado', situacao: 'preparando' } },
    { tipo: 'orcamentos', nome: 'pedidos aguardando pagamento', situacao: 'aguardando', query: { status: 'aguardando' } },
];
const UF_CODIGO = {
    RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29,
    MG: 31, ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53,
};

class Pendencia extends Error {
    constructor(mensagens, { bloqueia = true } = {}) {
        const lista = Array.isArray(mensagens) ? mensagens : [mensagens];
        super(lista.join(' · '));
        this.lista = lista;
        this.bloqueia = bloqueia;
    }
}
class ErroImportacao extends Error {
    constructor(mensagem, status = 409) { super(mensagem); this.status = status; }
}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const texto = (v) => String(v ?? '').trim();
const emAndamento = new Set();

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const prefixo = () => require('../../../utils/banco_empresa').prefixo();
const gravacao = () => require('../../../controllers/vendas/pedido_venda_gravacao').interno;
const vendas = () => require('../../../controllers/vendas/pedido_venda').interno;
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB COMMERCEPLUS' };

function horaLocal(somaMin = 0) {
    const d = new Date(Date.now() + somaMin * 60000);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ------------------------------------------------------------------------------------------------- pedido_commerceplus

const CAMPOS_REGISTRO = `ID, EMPRESA_ID, NUMERO, PEDIDO_ID, SITUACAO, STATUS_LOJA, PENDENCIA, TENTATIVAS, VERSAO_PEDIDO,
    IF(PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW(), 'S', 'N') AS PODE_TENTAR`;

async function registroDo(empresaId, numero, transaction = null, travar = false) {
    const [l] = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM ${B('principal')}.pedido_commerceplus
          WHERE EMPRESA_ID = :empresa AND NUMERO = :numero ${travar ? 'FOR UPDATE' : ''}`,
    { empresa: Number(empresaId), numero: String(numero) }, transaction);
    return l || null;
}

/** Registros já lidos de uma lista de ids (para pular sem gravar os que não mudaram): Map(id → registro). */
async function registrosDe(empresaId, numeros) {
    const mapa = new Map();
    for (let k = 0; k < numeros.length; k += 500) {
        const lote = numeros.slice(k, k + 500);
        const linhas = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM ${B('principal')}.pedido_commerceplus WHERE EMPRESA_ID = :empresa AND NUMERO IN (:lote)`,
            { empresa: Number(empresaId), lote });
        linhas.forEach((l) => mapa.set(String(l.NUMERO), l));
    }
    return mapa;
}

/**
 * Grava (ou atualiza) a linha do pedido lido. STATUS_LOJA só muda depois do processamento (marcar), para a próxima
 * leitura saber se o status mudou desde a última vez em que o pedido foi tratado.
 */
async function registrarLeitura(conf, pedido) {
    const doc = conversao.documentoDoPedido(pedido).documento;
    const r = conversao.resumo(pedido, { documento: doc });
    const repl = {
        empresa: conf.empresaId, numero: conversao.idPedido(pedido), forma: conversao.instituicao(pedido) || null,
        canal: conversao.canal(pedido).nome || null,
        criado: conversao.dataLoja(pedido.dt), nome: String(r.cliente.nome || '').slice(0, 100) || null, doc: r.cliente.documento || null,
        total: r.totais.total, resumo: JSON.stringify(r),
    };
    await executar(`INSERT INTO ${B('principal')}.pedido_commerceplus (EMPRESA_ID, NUMERO, FORMA_PAGAMENTO, CANAL_VENDA, DATA_PEDIDO_LOJA,
            CLIENTE_NOME, CLIENTE_DOCUMENTO, VALOR_TOTAL, RESUMO, SITUACAO, TENTATIVAS, DATA_CADASTRO)
        VALUES (:empresa, :numero, :forma, :canal, :criado, :nome, :doc, :total, :resumo, 'P', 0, NOW())
        ON DUPLICATE KEY UPDATE FORMA_PAGAMENTO = VALUES(FORMA_PAGAMENTO), CANAL_VENDA = VALUES(CANAL_VENDA), DATA_PEDIDO_LOJA = VALUES(DATA_PEDIDO_LOJA),
            CLIENTE_NOME = VALUES(CLIENTE_NOME), CLIENTE_DOCUMENTO = IFNULL(VALUES(CLIENTE_DOCUMENTO), CLIENTE_DOCUMENTO),
            VALOR_TOTAL = VALUES(VALOR_TOTAL), RESUMO = VALUES(RESUMO)`, repl);
    return registroDo(conf.empresaId, repl.numero);
}

async function marcar(id, campos, transaction = null) {
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_commerceplus SET ${sets.join(', ')}, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { ...campos, id }, transaction);
}

const textoPendencia = (lista) => {
    const t = [...new Set(lista.filter(Boolean))].join(' · ');
    return t ? (t.length > 200 ? `${t.slice(0, 197)}...` : t) : null;
};

async function registrarErro(registro, pedido, erro) {
    const tentativas = Math.min(255, (Number(registro.TENTATIVAS) || 0) + 1);
    const espera = ESPERAS_MINUTOS[tentativas - 1];
    const lista = erro instanceof Pendencia ? erro.lista : [`Erro ao importar: ${erro && erro.message ? erro.message : erro}`];
    await marcar(registro.ID, {
        SITUACAO: 'E', PENDENCIA: textoPendencia(lista), MENSAGEM: lista.join('\n').slice(0, 5000), TENTATIVAS: tentativas,
        PROXIMA_TENTATIVA: tentativas < MAX_TENTATIVAS && espera ? horaLocal(espera) : null, STATUS_LOJA: conversao.statusLoja(pedido) || null,
    });
    return { resultado: 'erro', pendencia: textoPendencia(lista) };
}

// ------------------------------------------------------------------------------------------------- cadastros do pedido

/**
 * Itens → produtos do SAX, pelo SKU: produto_commerceplus_ids da empresa e, sem ele, o próprio código do produto (é o SKU
 * que o desktop envia quando o produto não tem código da loja). Devolve { linhas: [{ produto, quantidade, unitario, nome }], problemas }.
 */
async function produtosDosItens(empresaId, itens) {
    const codigos = [...new Set(itens.map((i) => i.sku).filter(Boolean))];
    const problemas = [];
    const linhas = [];
    if (!codigos.length) return { linhas, problemas: itens.length ? ['Itens do pedido sem SKU'] : [] };
    const ligados = await consultar(`SELECT TRIM(i.COMMERCEPLUS_ID) AS codigo, i.PRODUTO_ID AS produto FROM ${B('publico')}.produto_commerceplus_ids i
        JOIN ${B('publico')}.cad_prod p ON p.CODIGO = i.PRODUTO_ID WHERE i.EMPRESA_ID = :empresa AND TRIM(i.COMMERCEPLUS_ID) IN (:codigos)`, { empresa: Number(empresaId), codigos });
    const numericos = codigos.filter((c) => /^[1-9]\d{0,8}$/.test(c)).map(Number);
    const proprios = numericos.length ? await consultar(`SELECT p.CODIGO AS produto FROM ${B('publico')}.cad_prod p WHERE p.CODIGO IN (:numericos)
          AND NOT EXISTS (SELECT 1 FROM ${B('publico')}.produto_commerceplus_ids i WHERE i.PRODUTO_ID = p.CODIGO AND i.EMPRESA_ID = :empresa AND TRIM(i.COMMERCEPLUS_ID) NOT IN ('', '0'))`,
    { numericos, empresa: Number(empresaId) }) : [];
    const mesmoSku = (a, b) => String(a).toUpperCase() === String(b).toUpperCase();
    for (const it of itens) {
        if (!it.sku) { problemas.push(`Item sem SKU (${it.nome})`); continue; }
        if (!(it.quantidade > 0)) { problemas.push(`Item ${it.sku} (${it.nome}) sem quantidade`); continue; }
        let p = [...new Set(ligados.filter((l) => mesmoSku(l.codigo, it.sku)).map((l) => Number(l.produto)))];
        if (!p.length) p = proprios.filter((l) => String(Number(l.produto)) === it.sku).map((l) => Number(l.produto));
        if (p.length > 1) problemas.push(`SKU ${it.sku} (${it.nome}) ligado a mais de um produto (${p.join(', ')}): deixe o código em um produto só`);
        else if (p.length === 1) linhas.push({ produto: p[0], quantidade: it.quantidade, unitario: it.unitario, nome: it.nome });
        else problemas.push(`Produto não encontrado: SKU ${it.sku} (${it.nome}). Ligue o código ao produto em Produtos > Mais ações > Commerceplus`);
    }
    return { linhas, problemas };
}

async function setorDoPedido(conf) {
    if (conf.setorPedido) return conf.setorPedido;
    if (!conf.id) return 0;
    const [s] = await consultar(`SELECT SETOR_ESTOQUE_ID AS setor FROM ${B('principal')}.integracao_commerceplus_setor_e
        WHERE INTEGRACAO_COMMERCEPLUS_ID = :integracao ORDER BY ID LIMIT 1`, { integracao: conf.id });
    return s ? Number(s.setor) || 0 : 0;
}

const CNPJ_SQL = "UPPER(REPLACE(REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '-', ''), '/', ''), ' ', ''))";

/** Fornecedor pelo CNPJ (sem diferenciar a formatação; o ativo primeiro), ou 0. */
async function fornecedorPorCnpj(cnpj) {
    if (!cnpj) return 0;
    const [f] = await consultar(`SELECT CODIGO AS codigo FROM ${B('publico')}.cad_forn WHERE ${CNPJ_SQL} = :cnpj ORDER BY (IFNULL(ATIVO, 'S') <> 'N') DESC, CODIGO LIMIT 1`, { cnpj });
    return f ? Number(f.codigo) : 0;
}

/**
 * Intermediador da venda, na ordem do desktop: fornecedor pelo CNPJ do intermediador; pelo canal e depois pelo CNPJ do
 * emitente em Fornecedores > Marketplaces (MARKETPLACE = 'COMMERCEPLUS'). canal = conversao.canal(). Devolve o código do
 * fornecedor, 0 quando falta a ligação ou null quando a loja não informou intermediador nenhum.
 */
async function intermediadorDoCanal(canal) {
    const codigos = [...new Set([canal.nome, canal.cnpj, canal.emitente].filter(Boolean))];
    if (!codigos.length) return null;
    const porCnpj = await fornecedorPorCnpj(canal.cnpj);
    if (porCnpj) return porCnpj;
    for (const codigo of codigos) {
        const [f] = await consultar(`SELECT m.FORNECEDOR_ID AS fornecedor FROM ${B('publico')}.fornecedor_marketplaces_ids m
              JOIN ${B('publico')}.cad_forn f ON f.CODIGO = m.FORNECEDOR_ID
             WHERE m.MARKETPLACE = :mkt AND TRIM(m.MARKETPLACE_ID) = :codigo ORDER BY m.FORNECEDOR_ID DESC LIMIT 1`, { mkt: MARKETPLACE, codigo });
        if (f) return Number(f.fornecedor);
    }
    return 0;
}

/** Transportadora ligada ao tipo do frete (cad_forn.COMMERCEPLUS_ID), ou 0. */
async function transportadoraDoFrete(tipo) {
    if (!tipo) return 0;
    const [t] = await consultar(`SELECT CODIGO AS codigo FROM ${B('publico')}.cad_forn WHERE TRIM(COMMERCEPLUS_ID) = :tipo
        ORDER BY (IFNULL(ATIVO, 'S') <> 'N') DESC, CODIGO LIMIT 1`, { tipo });
    return t ? Number(t.codigo) : 0;
}

/** O que falta ligar num pedido (canal e envio do resumo): { transportadora, intermediador } em S/N. */
async function ligacoesFaltando(resumo) {
    const c = (resumo && resumo.canal) || {};
    const e = (resumo && resumo.envio) || {};
    return {
        transportadora: !!e.codigo && !(await transportadoraDoFrete(e.codigo)),
        intermediador: (await intermediadorDoCanal({ nome: c.nome || '', cnpj: c.cnpj || '', emitente: c.emitente || '' })) === 0,
    };
}

async function codigoIbge(cidade, uf, daLoja = '') {
    if (daLoja && UF_CODIGO[uf] && daLoja.startsWith(String(UF_CODIGO[uf]))) return daLoja;
    if (!cidade || !UF_CODIGO[uf]) return '';
    const semAcento = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    try {
        const [l] = await consultar(`SELECT CODIGO_IBGE AS ibge FROM ${B('publico')}.municipios WHERE UF = :uf AND UPPER(NOME) IN (:nomes) LIMIT 1`,
            { uf: String(UF_CODIGO[uf]), nomes: [...new Set([String(cidade).toUpperCase(), semAcento(cidade)])] });
        return l && Number(l.ibge) ? String(l.ibge) : '';
    } catch (e) { return ''; }
}

const ROTULOS_CLIENTE = {
    nome: 'Nome', apelido: 'Nome fantasia', doc: 'CPF/CNPJ', email: 'E-mail', telefone: 'Telefone comercial', celular: 'Celular', endereco: 'Endereço',
    numero: 'Número', complemento: 'Complemento', bairro: 'Bairro', cidade: 'Cidade', estado: 'UF', cep: 'CEP',
};
const CAMPOS_ENDERECO = ['endereco', 'numero', 'complemento', 'bairro', 'cidade', 'estado', 'cep'];

/**
 * Cliente pelo CPF/CNPJ (sem diferenciar a formatação). Existente: só preenche o que estiver vazio (o endereço só se o
 * do cadastro estiver vazio, e então todo junto) — o desktop sobrescrevia o endereço (decisão 9). Novo: cadastrado
 * pelo serviço de clientes, com o endereço do cliente (ou o de entrega) e o e-mail.
 */
async function resolverCliente(dados, req) {
    const auditoria = require('../../../utils/auditoria');
    const digitos = dados.doc.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    const achados = await consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TRIM(APELIDO) AS apelido, TRIM(CPF) AS doc, TRIM(EMAIL) AS email,
            TRIM(TELEFONE_COM) AS telefone, TRIM(CELULAR) AS celular, TRIM(ENDERECO) AS endereco, TRIM(NUMERO) AS numero, TRIM(COMPLEMENTO) AS complemento,
            TRIM(BAIRRO) AS bairro, TRIM(CIDADE) AS cidade, TRIM(ESTADO) AS estado, TRIM(CEP) AS cep
          FROM ${B('publico')}.cad_clie
         WHERE UPPER(REPLACE(REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', ''), ' ', '')) = :d
         ORDER BY (IFNULL(ATIVO, 'S') <> 'N') DESC, CODIGO LIMIT 2`, { d: digitos });
    const vazio = (v) => !String(v ?? '').trim() || /^\(?0*\)?[\s0-]*$/.test(String(v).replace(/[()]/g, '')) || String(v).replace(/\D/g, '') === '00000000';
    if (achados.length) {
        const atual = achados[0];
        const novos = {};
        for (const campo of ['email', 'telefone', 'celular']) if (dados[campo] && vazio(atual[campo])) novos[campo] = dados[campo];
        if (dados.endereco && vazio(atual.endereco)) for (const c of CAMPOS_ENDERECO) if (dados[c]) novos[c] = dados[c];
        if (Object.keys(novos).length) {
            if (novos.cidade) novos.codigo_ibge = await codigoIbge(novos.cidade, novos.estado, dados.ibge);
            await require('../../geral/cliente').update({ codigo: atual.codigo, ...novos });
            const antes = Object.fromEntries(Object.keys(novos).filter((k) => ROTULOS_CLIENTE[k]).map((k) => [k, atual[k] || '']));
            const depois = Object.fromEntries(Object.keys(novos).filter((k) => ROTULOS_CLIENTE[k]).map((k) => [k, novos[k]]));
            await auditoria.registrar(reqSistema(req), {
                tabela: 'cad_clie', entidade: 'Cliente', registroId: atual.codigo, acao: 'A', antes, depois, rotulos: ROTULOS_CLIENTE,
                descricao: `${atual.apelido || atual.nome}: dados vazios preenchidos pelo pedido da Commerceplus`,
            });
        }
        return { codigo: Number(atual.codigo), criado: false };
    }
    const Cliente = require('../../../models/geral/cliente');
    const regras = await require('../../../utils/parametros_cliente').regras().catch(() => ({}));
    const novo = {
        tipo: dados.tipo, nome: dados.nome, apelido: dados.apelido, doc: dados.doc, rg: dados.rg || '', email: dados.email,
        telefone: dados.telefone, celular: dados.celular, endereco: dados.endereco, numero: dados.numero, complemento: dados.complemento, bairro: dados.bairro,
        cidade: dados.cidade, estado: dados.estado, cep: dados.cep, codigo_ibge: await codigoIbge(dados.cidade, dados.estado, dados.ibge), pais: '1058', ativo: 'S',
        consumidor_final: dados.tipo === 'F' ? 'S' : (regras.consumidor_final_padrao ? 'S' : 'N'), indicador_presenca: 2,
        observacoes: '', obs_bancaria: '', obs_comercial1: '', obs_comercial2: '', obs_comercial3: '', obs_pessoal: '', subregioes: [], contatos: [],
    };
    for (const [nome, attr] of Object.entries((Cliente && Cliente.rawAttributes) || {})) {
        if (nome === 'codigo' || attr.allowNull !== false || novo[nome] !== undefined) continue;
        novo[nome] = /INT|DECIMAL|FLOAT|DOUBLE/.test(String(attr.type && attr.type.key)) ? 0 : '';
    }
    const criado = await require('../../geral/cliente').create(novo);
    const codigo = Number(criado && criado.codigo);
    await auditoria.registrar(reqSistema(req), {
        tabela: 'cad_clie', entidade: 'Cliente', registroId: codigo, acao: 'I', antes: null,
        depois: Object.fromEntries(Object.keys(ROTULOS_CLIENTE).map((k) => [k, novo[k]])), rotulos: ROTULOS_CLIENTE,
        descricao: `${dados.apelido || dados.nome}: cadastrado pelo pedido da Commerceplus`,
    });
    return { codigo, criado: true };
}

// ------------------------------------------------------------------------------------------------- montagem e gravação

function ajustarParcelas(parcelas, total) {
    if (!parcelas.length) return parcelas;
    const q = parcelas.length;
    const base = Math.floor((total / q) * 100) / 100;
    return parcelas.map((p, i) => ({ ...p, valor: i === q - 1 ? r2(total - base * (q - 1)) : base }));
}

/** Tudo o que o pedido precisa antes de gravar (não grava nada). Pendência que impede → Pendencia; as demais → avisos. */
async function montar(conf, pedido, ctx, situacao) {
    const problemas = [];
    const avisos = [];
    const doc = conversao.documentoDoPedido(pedido);
    if (!doc.documento) problemas.push(doc.invalido ? `CPF/CNPJ inválido no pedido da loja (${doc.invalido})` : 'Pedido sem CPF/CNPJ do cliente');
    const entrega = conversao.entrega(pedido);
    if (!entrega.endereco || !entrega.cep) problemas.push('Pedido sem endereço de entrega (logradouro e CEP)');
    const itens = conversao.itens(pedido);
    if (!itens.length) problemas.push('Pedido sem produtos');
    const { linhas, problemas: pItens } = await produtosDosItens(conf.empresaId, itens);
    problemas.push(...pItens);
    const c = conversao.canal(pedido);
    const intermediador = await intermediadorDoCanal(c);
    if (intermediador === 0) {
        problemas.push(`Intermediador sem ligação: ${[c.nome, c.cnpj || c.emitente].filter(Boolean).join(' - ')}. Use "Ligar intermediador" neste pedido`);
    } else if (intermediador === null) avisos.push('A loja não informou o canal nem o intermediador da venda');
    const envio = conversao.envio(pedido);
    const transportadora = await transportadoraDoFrete(envio.codigo);
    if (envio.codigo && !transportadora) problemas.push(`Transportadora sem ligação: tipo de frete "${envio.nome}". Use "Ligar transportadora" neste pedido`);
    else if (!envio.codigo) avisos.push('A loja não informou o tipo do frete: o pedido entrou sem transportadora');
    const instituicao = conversao.instituicao(pedido);
    // Sem fornecedor com o CNPJ da instituição o pedido entra sem o intermediador do pagamento (a tela da integração mostra)
    const intermediadorPagamento = await fornecedorPorCnpj(instituicao);
    const filial = conf.empresaId;
    const vendedor = Number(conf.vendedorPadrao) || 0;
    if (!vendedor) problemas.push('Sem vendedor: configure o vendedor padrão na integração');
    const setor = await setorDoPedido(conf);
    if (!setor) problemas.push('Sem setor de estoque: configure o setor dos pedidos ou os setores de estoque na integração');
    const transacao = await require('../../fiscal/tributacao/transacao_venda').codigoDoParametro(filial);
    if (situacao === 'AI' && !transacao) problemas.push('Pedido sem transação de venda: preencha a transação padrão em Empresas > Parâmetros da empresa > Vendas');
    if (!ctx.regras) ctx.regras = await pagamento.regrasDaEmpresa(conf.empresaId, { configuracao: conf });
    const hoje = (conversao.dataLoja(pedido.dt) || horaLocal()).slice(0, 10);
    const pg = pagamento.calcular(pedido, ctx.regras, { hoje, pago: situacao === 'AI' });
    if (pg.pendencias.includes(pagamento.PENDENCIA_SEM_TIPO)) problemas.push(pagamento.PENDENCIA_SEM_TIPO);
    else avisos.push(...pg.pendencias);
    if (problemas.length) throw new Pendencia(problemas);

    const produtos = linhas.map((l, i) => ({
        sequencia: i + 1, produto: l.produto, quantidade: l.quantidade, unitario: l.unitario, desconto: 0, bruto: r2(l.quantidade * l.unitario), impostos: {},
    }));
    const bloqueados = await require('../../precos').bloqueio.conferir(produtos.map((p) => p.produto));
    if (bloqueados.length) throw new Pendencia(bloqueados);

    const v = vendas();
    const cab = {
        FILIAL: filial, VENDEDOR: vendedor, SETOR: setor, TABELA_PRECO_ID: conf.tabelaPrecoPedido || conf.tabelaPrecoProduto || 0,
        FORMA_PAGAMENTO: pg.forma_pagamento_id || conf.formaPagamentoPadrao || 0, TRANSPORTADORA: transportadora,
        FRETE: conf.fretePedido || 'C', VALOR_FRETE: pg.frete, OUTRAS_DESPESAS: pg.outras_despesas, ADIC_FINANCEIRO: pg.acrescimo,
        ID_INTERNA: conversao.idPedido(pedido).slice(0, 30), COD_EXTERNO: Number(conversao.idPedido(pedido).replace(/\D/g, '').slice(0, 15)) || 0,
        COMMERCEPLUS: 'S', MARKETPLACE: 'S', MARKETPLACE_INTERMEDIADOR_ID: intermediador || null, INTERMEDIADOR_PAGAMENTO_ID: intermediadorPagamento || null,
        DATA_ATUALIZACAO_INTEGRACAO: conversao.dataLoja(pedido.dt),
        OBSERVACOES: v.paraLatin1(conversao.observacao(pedido)).slice(0, 60000),
        ENDERECO_CLI: entrega.endereco || '', NUMERO_CLI: entrega.numero || '', COMPLEMENTO_CLI: entrega.complemento || '', BAIRRO_CLI: entrega.bairro || '',
        CIDADE_CLI: entrega.cidade || '', ESTADO_CLI: entrega.estado || '', CEP_CLI: entrega.cep || '',
        CODIGO_IBGE_CLI: await codigoIbge(entrega.cidade, entrega.estado, entrega.ibge),
    };
    for (const k of ['ENDERECO_CLI', 'NUMERO_CLI', 'COMPLEMENTO_CLI', 'BAIRRO_CLI', 'CIDADE_CLI']) if (cab[k]) cab[k] = v.paraLatin1(cab[k]);
    const parcelas = pg.parcelas.map((p) => ({ parcela: p.parcela, valor: p.valor, vencimento: p.vencimento, tipo_receb: pg.tipo_recebimento_id }));
    return { situacao, cab, produtos, parcelas, avisos, transacao, pagamento: pg, dadosCli: conversao.dadosCliente(pedido, doc.documento) };
}

async function gravarNovo(conf, pedido, registro, m, ctx) {
    const g = gravacao();
    const v = vendas();
    const numero = conversao.idPedido(pedido);
    const cliente = await resolverCliente(m.dadosCli, ctx.req);
    m.cab.CLIENTE = cliente.codigo;
    const quando = v.agora();
    await require('../../../controllers/vendas/pedido_venda_parametros').preencherPadroes({}, { cab: m.cab, parcelas: m.parcelas, os: false, dataCadastro: quando.data, paraLatin1: v.paraLatin1 });
    const erros = [];
    // Desconto do pedido (cupom, regra da loja) rateado nos itens, como o desktop
    g.ratearDesconto(m.produtos, r2(m.pagamento.desconto));
    await g.validarCodigos(m.cab, m.produtos, [], m.parcelas, erros, true);
    if (erros.length) throw new Pendencia(erros);
    const avisos = [...m.avisos];
    const usuario = Number(ctx.req && ctx.req.userId) || 0;

    const codigo = await db().transaction(async (t) => {
        const atual = await registroDo(conf.empresaId, numero, t, true);
        if (atual && Number(atual.PEDIDO_ID)) return -Number(atual.PEDIDO_ID);
        const fiscal = { transacao: m.transacao, presenca: { nfe: 2, indice: 2 }, consumidor: null };
        const imp = await g.calcularImpostos(null, { efetivo: m.cab, produtos: m.produtos, servicos: [], transaction: t, fiscal });
        const totais = { ...g.totais(m.produtos, []), TOTAL_GERAL: r2(imp.totalGeral) };
        let parcelas = m.parcelas;
        const soma = r2(parcelas.reduce((s, p) => s + p.valor, 0));
        const diferenca = Math.abs(r2(soma - totais.TOTAL_GERAL));
        if (diferenca > 0.05) {
            avisos.push(`Total no MaestriaTech (${totais.TOTAL_GERAL.toFixed(2).replace('.', ',')}) diferente do total da loja (${soma.toFixed(2).replace('.', ',')}): confira os impostos e as parcelas`);
        }
        if (diferenca > 0.004) parcelas = ajustarParcelas(parcelas, totais.TOTAL_GERAL);
        const aprovado = m.situacao === 'AI';
        const id = await g.inserir('cad_orca', {
            TIPO: '1', SITUACAO: m.situacao, DATA_CADASTRO: quando.data, HORA_CADASTRO: quando.hora,
            ...(aprovado ? { DATA_PEDIDO: quando.data, HORA_PEDIDO: quando.hora, DATA_APROV: quando.data, HORA_APROV: quando.hora } : {}),
            LIG_ID_USUARIO: usuario, TABELA: 'P', STATUS: 0, QTDE_PARCELAS: parcelas.length, OBSERVACOES2: '',
            ...m.cab, ...totais, ...imp.cabecalho, TRANSACAO: m.transacao || 0, INDICADOR_PRESENCA: 2,
        }, t);
        const errosT = [];
        await g.gravarProdutos(id, m.produtos, m.cab.TABELA_PRECO_ID, t, errosT);
        await g.gravarParcelas(id, parcelas, t, errosT);
        if (errosT.length) throw new Pendencia(errosT);
        await g.gravarImpostosItens(id, imp, t);
        // "Separar produtos automaticamente" (SEPARAR_PRODUTOS_PEDIDO, como o desktop): quantidade separada = quantidade
        if (conf.separarProdutos) await executar(`UPDATE ${B('principal')}.pro_orca SET QTDE_SEPARADA = QUANTIDADE WHERE ORCAMENTO = :id`, { id }, t);
        await marcar(registro.ID, {
            PEDIDO_ID: id, SITUACAO: 'I', PENDENCIA: textoPendencia(avisos), MENSAGEM: avisos.join('\n') || null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
            STATUS_LOJA: conversao.statusLoja(pedido) || null,
        }, t);
        return id;
    });
    if (codigo < 0) return { resultado: 'sem_mudanca', pedido_id: -codigo };

    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (versao && versao.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(versao.versao).slice(0, 40) });
    const resumoLog = await gravacao().resumoParaLog(codigo).catch(() => null);
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: m.situacao === 'AI' ? 'Pedido de venda' : 'Orçamento de venda', registroId: codigo, acao: 'I', depois: resumoLog,
        descricao: `nº ${codigo} incluído pela integração Commerceplus (pedido ${numero} da loja)${cliente.criado ? '; cliente cadastrado' : ''}`,
    });
    // "Integrar estoque ao sincronizar pedidos" (INTEGRA_ESTOQUE_SINCRONIZAR_PED): o estoque dos produtos vai de novo à loja
    if (conf.estoqueAoImportar) {
        await require('./fila').enfileirarProdutos(conf, m.produtos.map((p) => p.produto), { estoque: true, preco: false })
            .catch((e) => console.error('[commerceplus] estoque ao importar:', e.message));
    }
    return { resultado: 'importado', pedido_id: codigo, situacao: m.situacao, cliente_criado: cliente.criado, pendencia: textoPendencia(avisos) };
}

/** Pedido que o desktop já tinha importado (antes de a empresa passar para a web): só liga a linha a ele. */
async function adotarDoDesktop(conf, pedido, registro) {
    const doc = conversao.documentoDoPedido(pedido).documento;
    const [o] = await consultar(`SELECT o.CODIGO AS codigo FROM ${B('principal')}.cad_orca o LEFT JOIN ${B('publico')}.cad_clie c ON c.CODIGO = o.CLIENTE
        WHERE o.COMMERCEPLUS = 'S' AND o.ID_INTERNA = :numero AND (o.FILIAL = :empresa OR IFNULL(o.FILIAL, 0) = 0)
          ${doc ? "AND UPPER(REPLACE(REPLACE(REPLACE(REPLACE(IFNULL(c.CPF, ''), '.', ''), '-', ''), '/', ''), ' ', '')) = :doc" : ''}
        ORDER BY (o.FILIAL = :empresa) DESC, o.CODIGO DESC LIMIT 1`,
    { empresa: conf.empresaId, numero: conversao.idPedido(pedido).slice(0, 30), doc });
    if (!o) return null;
    const versao = await require('../../vendas/pedido_versao').calcular(Number(o.codigo)).catch(() => null);
    const v = versao && versao.versao ? String(versao.versao).slice(0, 40) : null;
    await marcar(registro.ID, {
        PEDIDO_ID: Number(o.codigo), SITUACAO: 'I', PENDENCIA: null, MENSAGEM: 'Pedido já importado pelo MaestriaTech desktop', TENTATIVAS: 0, PROXIMA_TENTATIVA: null, VERSAO_PEDIDO: v,
    });
    return { ...registro, PEDIDO_ID: Number(o.codigo), SITUACAO: 'I', VERSAO_PEDIDO: v };
}

/** Orçamento (EA) importado que a loja aprovou: vira pedido aprovado, se não foi alterado no SAX. */
async function aprovarNoSax(conf, pedido, registro, ctx) {
    const v = vendas();
    const codigo = Number(registro.PEDIDO_ID);
    const numero = conversao.idPedido(pedido);
    const r = await v.registroParaAcao(codigo);
    if (!r) return marcarAviso(registro, pedido, `Aprovado na loja, mas o orçamento ${codigo} não existe mais no MaestriaTech`);
    if (r.situacao !== 'EA') return marcarImportado(registro, pedido);
    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    const alterado = !versao || !registro.VERSAO_PEDIDO || versao.versao !== registro.VERSAO_PEDIDO;
    if (alterado) return marcarAviso(registro, pedido, `Aprovado na loja, mas o orçamento ${codigo} foi alterado no MaestriaTech depois da importação: aprove-o pela tela de Orçamentos`);
    if (!ctx.regras) ctx.regras = await pagamento.regrasDaEmpresa(conf.empresaId, { configuracao: conf });
    const pg = pagamento.calcular(pedido, ctx.regras, { hoje: (conversao.dataLoja(pedido.dt) || horaLocal()).slice(0, 10), pago: true });
    const quando = v.agora();
    const ok = await db().transaction(async (t) => {
        const atual = await v.registroParaAcao(codigo, t);
        if (!atual || atual.situacao !== 'EA') return false;
        await v.executar(`UPDATE ${B('principal')}.cad_orca SET SITUACAO = 'AI', DATA_PEDIDO = :data, HORA_PEDIDO = :hora, DATA_APROV = :data, HORA_APROV = :hora
            WHERE CODIGO = :codigo AND SITUACAO = 'EA'`, { data: quando.data, hora: quando.hora, codigo }, t);
        const [tot] = await consultar(`SELECT TOTAL_GERAL AS total FROM ${B('principal')}.cad_orca WHERE CODIGO = :codigo`, { codigo }, t);
        const parcelas = ajustarParcelas(pg.parcelas.map((p) => ({ parcela: p.parcela, valor: p.valor, vencimento: p.vencimento, tipo_receb: pg.tipo_recebimento_id })), r2(tot && tot.total));
        const erros = [];
        if (pg.tipo_recebimento_id) await gravacao().gravarParcelas(codigo, parcelas, t, erros);
        await marcar(registro.ID, {
            SITUACAO: 'I', PENDENCIA: textoPendencia(pg.pendencias.filter((x) => x !== pagamento.PENDENCIA_SEM_TIPO)), STATUS_LOJA: conversao.statusLoja(pedido) || null,
        }, t);
        return true;
    });
    if (!ok) return marcarImportado(registro, pedido);
    const nova = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (nova && nova.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(nova.versao).slice(0, 40) });
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: 'Pedido de venda', registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES.EA, data_pedido: '' }, depois: { situacao: v.SITUACOES.AI, data_pedido: v.dataBr(quando.data) },
        descricao: `nº ${codigo} aprovado pela integração Commerceplus: pedido ${numero} aprovado na loja`,
    });
    return { resultado: 'aprovado', pedido_id: codigo };
}

async function marcarAviso(registro, pedido, aviso) {
    await marcar(registro.ID, { SITUACAO: 'I', PENDENCIA: textoPendencia([aviso]), MENSAGEM: aviso, STATUS_LOJA: conversao.statusLoja(pedido) || null });
    return { resultado: 'pendencia', pedido_id: Number(registro.PEDIDO_ID), pendencia: aviso };
}
/** Cancelado, recusado ou estornado na loja: só avisa (o pedido do SAX não muda). */
async function avisarCancelado(registro, pedido) {
    const [o] = await consultar(`SELECT SITUACAO AS s FROM ${B('principal')}.cad_orca WHERE CODIGO = :c`, { c: Number(registro.PEDIDO_ID) });
    if (!o || o.s === 'CA') return marcarImportado(registro, pedido);
    return marcarAviso(registro, pedido, `Pedido ${conversao.statusLoja(pedido)} na loja: o ${o.s === 'EA' ? 'orçamento' : 'pedido'} ${registro.PEDIDO_ID} continua no MaestriaTech (cancele-o em Vendas, se for o caso)`);
}
async function marcarImportado(registro, pedido) {
    await marcar(registro.ID, { SITUACAO: 'I', STATUS_LOJA: conversao.statusLoja(pedido) || null });
    return { resultado: 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) };
}

/** O pedido já foi tratado com este status e não precisa de nada? (registro = linha lida antes de gravar) */
function semMudanca(registro, pedido, forcar) {
    if (!registro || forcar) return false;
    const mesmoStatus = texto(registro.STATUS_LOJA) === conversao.statusLoja(pedido);
    if (['I', 'G'].includes(registro.SITUACAO) && mesmoStatus) return true;
    if (registro.SITUACAO === 'E' && mesmoStatus && registro.PODE_TENTAR !== 'S') return true;
    if (registro.SITUACAO === 'E' && Number(registro.TENTATIVAS) >= MAX_TENTATIVAS && mesmoStatus) return true;
    return false;
}

/**
 * Um pedido da loja (item de GET /pedidos). ctx: { http, req, forcar, regras, anterior (registro já lido) }.
 * Devolve { resultado: importado | aprovado | pendencia | erro | sem_mudanca | ignorado, ... }.
 */
async function processarPedido(conf, pedido, ctx = {}) {
    if (!conversao.idPedido(pedido)) return { resultado: 'ignorado' };
    if (ctx.anterior !== undefined && semMudanca(ctx.anterior, pedido, ctx.forcar)) {
        return { resultado: 'sem_mudanca', pedido_id: Number(ctx.anterior.PEDIDO_ID) || null };
    }
    let registro = await registrarLeitura(conf, pedido);
    if (semMudanca(registro, pedido, ctx.forcar)) return { resultado: registro.SITUACAO === 'G' ? 'ignorado' : 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) || null };
    const situacaoLoja = conversao.situacaoDaLoja(pedido);
    try {
        if (!Number(registro.PEDIDO_ID)) registro = (await adotarDoDesktop(conf, pedido, registro)) || registro;
        if (Number(registro.PEDIDO_ID)) {
            if (situacaoLoja === 'cancelado') return await avisarCancelado(registro, pedido);
            if (situacaoLoja === 'pago') return await aprovarNoSax(conf, pedido, registro, ctx);
            return await marcarImportado(registro, pedido);
        }
        const situacao = conversao.situacaoSax(situacaoLoja);
        if (!situacao) {
            await marcar(registro.ID, {
                SITUACAO: 'P', PENDENCIA: null, PROXIMA_TENTATIVA: null, STATUS_LOJA: conversao.statusLoja(pedido) || null,
                MENSAGEM: situacaoLoja === 'cancelado' ? `Cancelado na loja (${conversao.statusLoja(pedido)}): não entra no MaestriaTech`
                    : `Status "${conversao.statusLoja(pedido) || 'sem status'}" na loja: só entram os aprovados e os que aguardam pagamento`,
            });
            return { resultado: 'ignorado' };
        }
        let completo = pedido;
        // Lista sem o endereço: o desktop buscava o pedido completo
        if (!conversao.entrega(pedido).cep && ctx.http) {
            const lido = await lerPedido(ctx.http, conversao.idPedido(pedido)).catch(() => null);
            if (lido) completo = { ...pedido, endereco: lido.endereco || pedido.endereco, cliente: { ...(pedido.cliente || {}), ...(lido.cliente || {}) } };
        }
        const m = await montar(conf, completo, ctx, situacao);
        return await gravarNovo(conf, pedido, registro, m, ctx);
    } catch (erro) {
        if (!(erro instanceof Pendencia)) console.error(`[commerceplus] pedido ${conversao.idPedido(pedido)}:`, erro && erro.message);
        registro = (await registroDo(conf.empresaId, conversao.idPedido(pedido))) || registro;
        if (Number(registro.PEDIDO_ID)) return marcarAviso(registro, pedido, erro instanceof Pendencia ? erro.message : `Erro: ${erro.message}`);
        return registrarErro(registro, pedido, erro);
    }
}

// ------------------------------------------------------------------------------------------------- importação

function novoResumo() {
    return { lidos: 0, importados: 0, aprovados: 0, com_pendencia: 0, com_erro: 0, sem_mudanca: 0, ignorados: 0, mensagens: [] };
}
function contar(resumo, r, numero) {
    resumo.lidos += 1;
    const chave = { importado: 'importados', aprovado: 'aprovados', pendencia: 'com_pendencia', erro: 'com_erro', sem_mudanca: 'sem_mudanca', ignorado: 'ignorados' }[r.resultado];
    if (chave) resumo[chave] += 1;
    if (r.resultado === 'importado' && r.pendencia) resumo.com_pendencia += 1;
    if ((r.resultado === 'erro' || r.resultado === 'pendencia') && resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${numero}: ${r.pendencia}`);
}

/**
 * Lê os pedidos (consultas do desktop, conforme "Importar pedidos" e "Importar orçamentos") e devolve a lista sem
 * repetidos. Erro numa consulta depois da primeira página não perde o que foi lido.
 */
async function lerDaLoja(conf, cliente, resumo) {
    const porId = new Map();
    const usadas = CONSULTAS.filter((c) => (c.tipo === 'pedidos' ? conf.sincronizarPedidos : conf.sincronizarOrcamentos));
    for (const c of usadas) {
        const r = await cliente.listarPaginas('v1/pedidos', c.query);
        if (r.erro) resumo.mensagens.push(`Leitura dos ${c.nome} interrompida na página ${r.paginas + 1}: ${r.erro.message}`);
        for (const p of r.itens) {
            const id = conversao.idPedido(p);
            // Como o desktop, confere o status de cada pedido (a loja pode devolver outros)
            if (id && !porId.has(id) && conversao.situacaoDaLoja(p) === c.situacao) porId.set(id, p);
        }
    }
    return [...porId.values()];
}

/**
 * Pedidos importados e ainda não faturados que saíram das consultas: lê um a um para saber se foram cancelados (só
 * avisa) ou aprovados. Falha numa leitura não interrompe a importação.
 */
async function conferirSumidos(conf, lidos, ctx, resumo) {
    const linhas = await consultar(`SELECT p.ID AS id, p.NUMERO AS numero, p.STATUS_LOJA AS status FROM ${B('principal')}.pedido_commerceplus p
          JOIN ${B('principal')}.cad_orca o ON o.CODIGO = p.PEDIDO_ID AND o.SITUACAO IN ('EA', 'AI')
         WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND IFNULL(p.RETORNO_NOTA_ID, 0) = 0
           AND IFNULL(p.DATA_PEDIDO_LOJA, p.DATA_CADASTRO) >= DATE_SUB(NOW(), INTERVAL 30 DAY)
           AND (p.ULTIMA_CONSULTA IS NULL OR p.ULTIMA_CONSULTA < DATE_SUB(NOW(), INTERVAL 6 HOUR))
         ORDER BY p.ULTIMA_CONSULTA, p.ID LIMIT 1000`, { empresa: conf.empresaId });
    const presentes = new Set(lidos.map(conversao.idPedido));
    const sumidos = linhas.filter((l) => !presentes.has(String(l.numero)) && !/cancel|reprov|recus|estorn|devolv/.test(texto(l.status))).slice(0, CANCELADOS_POR_RODADA);
    for (const l of sumidos) {
        try {
            const pedido = await lerPedido(ctx.http, l.numero);
            await marcar(l.id, { ULTIMA_CONSULTA: horaLocal() });
            const situacao = pedido ? conversao.situacaoDaLoja(pedido) : 'outra';
            if (!['cancelado', 'pago'].includes(situacao) || conversao.statusLoja(pedido) === texto(l.status)) continue;
            contar(resumo, await processarPedido(conf, pedido, ctx), l.numero);
        } catch (erro) {
            if (erro.status !== 404) { resumo.mensagens.push(`Conferência dos cancelados interrompida: ${erro.message}`); return; }
            await marcar(l.id, { ULTIMA_CONSULTA: horaLocal() });
        }
    }
}

/** Importa os pedidos da loja (rotina ou "Sincronizar pedidos"). opcoes: { req, http (testes) }. */
async function importar(conf, { req = null, http = null } = {}) {
    if (!conf || !conf.ativo) throw new ErroImportacao('A integração Commerceplus desta empresa está desligada.');
    if (conf.processadoPor !== 'WEB') throw new ErroImportacao('Os pedidos desta empresa são importados pelo MaestriaTech desktop. Para importar pelo MaestriaTech, escolha "MaestriaTech" em "Quem processa" na tela da integração.');
    if (!conf.sincronizarPedidos && !conf.sincronizarOrcamentos) throw new ErroImportacao('Ligue "Importar pedidos" ou "Importar orçamentos" na tela da integração.');
    const chave = `${prefixo()}:${conf.empresaId}`;
    if (emAndamento.has(chave)) throw new ErroImportacao('A importação de pedidos desta empresa já está em andamento. Aguarde alguns instantes.');
    emAndamento.add(chave);
    const resumo = novoResumo();
    try {
        const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'pedidos' });
        const ctx = { http: cliente, req, regras: null };
        const pedidos = await lerDaLoja(conf, cliente, resumo);
        const anteriores = await registrosDe(conf.empresaId, pedidos.map(conversao.idPedido));
        for (const pedido of pedidos) {
            const id = conversao.idPedido(pedido);
            contar(resumo, await processarPedido(conf, pedido, { ...ctx, anterior: anteriores.get(id) || null }), id);
        }
        await conferirSumidos(conf, pedidos, ctx, resumo);
        return resumo;
    } finally {
        emAndamento.delete(chave);
    }
}

/** Pedido avulso da loja (GET /v1/pedidos/:id): o objeto ou uma lista com ele. */
async function lerPedido(cliente, numero) {
    const r = await cliente.chamar('GET', `v1/pedidos/${encodeURIComponent(numero)}`);
    const p = Array.isArray(r) ? r.find((x) => conversao.idPedido(x) === String(numero)) || null : r;
    return p && conversao.idPedido(p) ? p : null;
}

/** Reprocessa pedidos já lidos (linhas de pedido_commerceplus da mesma empresa), zerando as tentativas. */
async function reprocessar(conf, registros, { req = null, http = null } = {}) {
    const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'reprocessar' });
    const ctx = { http: cliente, req, regras: null, forcar: true };
    const resultados = [];
    for (const reg of registros) {
        await marcar(reg.ID, { TENTATIVAS: 0, PROXIMA_TENTATIVA: null, USUARIO_ID: Number(req && req.userId) || null });
        try {
            const pedido = await lerPedido(cliente, reg.NUMERO);
            if (!pedido) throw new Error('a loja não devolveu o pedido');
            resultados.push({ id: reg.ID, numero: reg.NUMERO, ...(await processarPedido(conf, pedido, ctx)) });
        } catch (erro) {
            resultados.push({ id: reg.ID, numero: reg.NUMERO, resultado: 'erro', pendencia: erro.message });
        }
    }
    return resultados;
}

async function rotina(empresas) {
    for (const conf of empresas) {
        try {
            const r = await importar(conf);
            if (r.importados || r.aprovados || r.com_erro) {
                console.log(`[commerceplus] empresa ${conf.empresaId}: ${r.lidos} pedido(s) lido(s), ${r.importados} importado(s), ${r.aprovados} aprovado(s), ${r.com_erro} com erro`);
            }
        } catch (erro) {
            if (!(erro instanceof ErroImportacao)) console.error(`[commerceplus] pedidos da empresa ${conf.empresaId}:`, erro.message);
        }
    }
}

module.exports = {
    importar, reprocessar, processarPedido, montar, resolverCliente, produtosDosItens, setorDoPedido, intermediadorDoCanal, transportadoraDoFrete, fornecedorPorCnpj,
    ligacoesFaltando, ajustarParcelas, semMudanca, lerDaLoja, lerPedido, conferirSumidos, rotina, Pendencia, ErroImportacao, CONSULTAS, SITUACOES, MAX_TENTATIVAS,
    ESPERAS_MINUTOS, MARKETPLACE, textoPendencia,
};
