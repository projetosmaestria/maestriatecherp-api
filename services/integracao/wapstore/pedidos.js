const { QueryTypes } = require('sequelize');
const conversao = require('./conversao');
const pagamento = require('./pagamento');
const ligacoes = require('./ligacoes');
const produtosDaLoja = require('./produtos');

/*
 * Wapstore — importação dos pedidos da loja (docs/integracao_wapstore/). Mesmo desenho da Tray, com as regras do desktop
 * (uIntegracaoWapstore.pas) e os defeitos dele corrigidos (levantamento).
 *
 * Leitura (decisão 4), para cada situação escolhida na configuração (pedido e orçamento):
 *   pela lista   GET /orders?status=<id>&offset=&limit=
 *   pela fila    GET /orders/queue?status=<id>&limit=  — o pedido só sai da fila da loja (DELETE /orders/queue/<número>) depois
 *                de gravado no SAX ou já tratado; com erro, continua nela (NA_FILA = 'S' em pedido_wapstore)
 * O pedido vem completo nas duas. Pedido com erro NÃO trava os outros (novas tentativas em 5, 15, 60 e 240 minutos, até 5).
 *
 * Controle: cada pedido lido vira uma linha de principal.pedido_wapstore (única por empresa + número da loja), ligada ao
 * cad_orca por PEDIDO_ID. Pedido que o DESKTOP já importou (cad_orca com WAPSTORE = 'S' e o número da loja) é adotado: a linha
 * passa a apontar para ele e nada é gravado de novo.
 *   SITUACAO  P aguardando · I importado · E com erro (não gravado) · G descartado pelo usuário · C cancelado
 *
 * Ligações (decisão 9): transportadora, canal de venda, vendedor, cupom e produto (ligacoes.js, produtos.js). Sem a ligação o
 * pedido espera na lista com o motivo; o usuário liga ali mesmo e o pedido é reprocessado.
 *
 * Cancelados na loja (decisão 6): GET /orders/queue?status=<cancelado>. O pedido importado é cancelado no SAX se não foi
 * faturado nem separado; o restante vira aviso. Orçamentos que saíram das listas são consultados um a um.
 *
 * Situação final (rotinaFinal): pedidos do último mês, GET /orders/<número>; igual à situação final da configuração →
 * cad_orca.WAPSTORE_STATUS_FINAL = 'S'.
 *
 * Gravação: as peças da gravação única do pedido (controllers/vendas/pedido_venda_gravacao.js `interno`) numa transação:
 * cad_orca + pro_orca + par_orca, impostos, códigos conferidos, auditoria.
 */

const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const SITUACOES = { P: 'Aguardando', I: 'Importado', E: 'Com erro', G: 'Descartado', C: 'Cancelado' };
const CONSULTAS_AVULSAS = 20;
const MAX_LOTES_FILA = 20;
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
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB WAPSTORE' };

function horaLocal(somaMin = 0) {
    const d = new Date(Date.now() + somaMin * 60000);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ------------------------------------------------------------------------------------------------- pedido_wapstore

const CAMPOS_REGISTRO = `ID, EMPRESA_ID, NUMERO, PEDIDO_ID, SITUACAO, STATUS_LOJA, MODIFICADO_LOJA, PENDENCIA, TENTATIVAS, VERSAO_PEDIDO, NA_FILA,
    IF(PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW(), 'S', 'N') AS PODE_TENTAR`;

async function registroDo(empresaId, numero, transaction = null, travar = false) {
    const [l] = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM ${B('principal')}.pedido_wapstore
          WHERE EMPRESA_ID = :empresa AND NUMERO = :numero ${travar ? 'FOR UPDATE' : ''}`,
    { empresa: Number(empresaId), numero: String(numero) }, transaction);
    return l || null;
}

/** Registros já lidos de uma lista de ids (para pular sem gravar os que não mudaram): Map(id → registro). */
async function registrosDe(empresaId, numeros) {
    const mapa = new Map();
    for (let k = 0; k < numeros.length; k += 500) {
        const lote = numeros.slice(k, k + 500);
        const linhas = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM ${B('principal')}.pedido_wapstore WHERE EMPRESA_ID = :empresa AND NUMERO IN (:lote)`,
            { empresa: Number(empresaId), lote });
        linhas.forEach((l) => mapa.set(String(l.NUMERO), l));
    }
    return mapa;
}

/**
 * Grava (ou atualiza) a linha do pedido lido. STATUS_LOJA e MODIFICADO_LOJA só mudam depois do processamento (marcar), para a próxima
 * leitura saber se o pedido mudou desde a última vez em que o pedido foi tratado.
 */
async function registrarLeitura(conf, pedido) {
    const doc = conversao.documentoDoPedido(pedido).documento;
    const r = conversao.resumo(pedido, { documento: doc });
    const repl = {
        empresa: conf.empresaId, numero: conversao.idPedido(pedido), forma: conversao.formaPagamento(pedido) || null,
        canal: conversao.canal(pedido).nome || null, parceiro: conversao.canal(pedido).parceiro || null,
        criado: conversao.dataPedido(pedido), nome: String(r.cliente.nome || '').slice(0, 100) || null, doc: r.cliente.documento || null,
        total: r.totais.total, resumo: JSON.stringify(r),
    };
    await executar(`INSERT INTO ${B('principal')}.pedido_wapstore (EMPRESA_ID, NUMERO, FORMA_PAGAMENTO, CANAL_VENDA, PARCEIRO_CANAL, DATA_PEDIDO_LOJA,
            CLIENTE_NOME, CLIENTE_DOCUMENTO, VALOR_TOTAL, RESUMO, SITUACAO, TENTATIVAS, DATA_CADASTRO)
        VALUES (:empresa, :numero, :forma, :canal, :parceiro, :criado, :nome, :doc, :total, :resumo, 'P', 0, NOW())
        ON DUPLICATE KEY UPDATE FORMA_PAGAMENTO = VALUES(FORMA_PAGAMENTO), CANAL_VENDA = VALUES(CANAL_VENDA), PARCEIRO_CANAL = VALUES(PARCEIRO_CANAL), DATA_PEDIDO_LOJA = VALUES(DATA_PEDIDO_LOJA),
            CLIENTE_NOME = VALUES(CLIENTE_NOME), CLIENTE_DOCUMENTO = IFNULL(VALUES(CLIENTE_DOCUMENTO), CLIENTE_DOCUMENTO),
            VALOR_TOTAL = VALUES(VALOR_TOTAL), RESUMO = VALUES(RESUMO)`, repl);
    return registroDo(conf.empresaId, repl.numero);
}

async function marcar(id, campos, transaction = null) {
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_wapstore SET ${sets.join(', ')}, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { ...campos, id }, transaction);
}

/** Situação e alteração da loja já tratadas (para a próxima leitura pular o que não mudou). */
const visto = (pedido) => ({ STATUS_LOJA: conversao.statusLoja(pedido) || null, MODIFICADO_LOJA: conversao.modificado(pedido) || null });

const nomeDaSituacao = (pedido) => conversao.nomeStatus(pedido) || conversao.statusLoja(pedido) || 'não informada';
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
        PROXIMA_TENTATIVA: tentativas < MAX_TENTATIVAS && espera ? horaLocal(espera) : null, ...visto(pedido),
    });
    return { resultado: 'erro', pendencia: textoPendencia(lista) };
}

// ------------------------------------------------------------------------------------------------- cadastros do pedido

async function setorDoPedido(conf) {
    if (conf.setorPedido) return conf.setorPedido;
    if (!conf.id) return 0;
    const [s] = await consultar(`SELECT SETOR_ESTOQUE_ID AS setor FROM ${B('principal')}.integracao_wapstore_setor_estoq
        WHERE INTEGRACAO_WAPSTORE_ID = :integracao ORDER BY ID LIMIT 1`, { integracao: conf.id });
    return s ? Number(s.setor) || 0 : 0;
}

async function codigoIbge(cidade, uf) {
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
 * do cadastro estiver vazio, e então todo junto) — o desktop sobrescrevia o endereço (decisão 7). Novo: cadastrado
 * pelo serviço de clientes, com o endereço de entrega (a loja só informa este) e o e-mail.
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
            if (novos.cidade) novos.codigo_ibge = await codigoIbge(novos.cidade, novos.estado);
            await require('../../geral/cliente').update({ codigo: atual.codigo, ...novos });
            const antes = Object.fromEntries(Object.keys(novos).filter((k) => ROTULOS_CLIENTE[k]).map((k) => [k, atual[k] || '']));
            const depois = Object.fromEntries(Object.keys(novos).filter((k) => ROTULOS_CLIENTE[k]).map((k) => [k, novos[k]]));
            await auditoria.registrar(reqSistema(req), {
                tabela: 'cad_clie', entidade: 'Cliente', registroId: atual.codigo, acao: 'A', antes, depois, rotulos: ROTULOS_CLIENTE,
                descricao: `${atual.apelido || atual.nome}: dados vazios preenchidos pelo pedido da Wapstore`,
            });
        }
        return { codigo: Number(atual.codigo), criado: false };
    }
    const Cliente = require('../../../models/geral/cliente');
    const regras = await require('../../../utils/parametros_cliente').regras().catch(() => ({}));
    const novo = {
        tipo: dados.tipo, nome: dados.nome, apelido: dados.apelido, doc: dados.doc, rg: dados.rg || '', email: dados.email,
        telefone: dados.telefone, celular: dados.celular, endereco: dados.endereco, numero: dados.numero, complemento: dados.complemento, bairro: dados.bairro,
        cidade: dados.cidade, estado: dados.estado, cep: dados.cep, codigo_ibge: await codigoIbge(dados.cidade, dados.estado), pais: '1058', ativo: 'S',
        consumidor_final: dados.consumidor_final || regras.consumidor_final_padrao ? 'S' : 'N', indicador_presenca: 2,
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
        descricao: `${dados.apelido || dados.nome}: cadastrado pelo pedido da Wapstore`,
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
    const { linhas, problemas: pItens, avisos: aItens } = await produtosDaLoja.dosItens(conf, itens);
    problemas.push(...pItens);
    avisos.push(...aItens);
    const c = conversao.canal(pedido);
    const intermediador = await ligacoes.intermediador(c);
    if (intermediador === 0) problemas.push(`Canal de venda sem ligação: "${c.nome || c.parceiro}". Use "Ligar canal de venda" neste pedido`);
    const envio = conversao.envio(pedido);
    const transportadora = await ligacoes.transportadora(envio.codigo);
    if (envio.codigo && !transportadora) problemas.push(`Transportadora sem ligação: frete "${envio.nome}" (código ${envio.codigo}). Use "Ligar transportadora" neste pedido`);
    else if (!envio.codigo) avisos.push('A loja não informou o frete: o pedido entrou sem transportadora');
    // Com "Importar sem empresa", tudo é conferido e calculado pela empresa da integração; só o pedido fica sem ela
    const filial = conf.empresaId;
    const v0 = conversao.vendedor(pedido);
    const { codigo: vendedor, falta } = await ligacoes.vendedorDo(conf, v0);
    if (falta === 'cupom') problemas.push(`Cupom sem vendedor ligado: ${v0.hash || v0.cupom}. Use "Ligar cupom" neste pedido`);
    else if (falta === 'vendedor') problemas.push(`Vendedor da loja sem ligação: ${v0.nome || v0.seller}. Use "Ligar vendedor" neste pedido`);
    else if (!vendedor) problemas.push('Sem vendedor: configure o vendedor padrão na integração');
    const setor = await setorDoPedido(conf);
    if (!setor) problemas.push('Sem setor de estoque: configure o setor dos pedidos ou os setores de estoque na integração');
    const transacao = await require('../../fiscal/tributacao/transacao_venda').codigoDoParametro(filial);
    if (situacao === 'AI' && !transacao) problemas.push('Pedido sem transação de venda: preencha a transação padrão em Empresas > Parâmetros da empresa > Vendas');
    if (!ctx.regras) ctx.regras = await pagamento.regrasDaEmpresa(conf.empresaId, { configuracao: conf });
    const hoje = (conversao.dataPedido(pedido) || horaLocal()).slice(0, 10);
    const pg = pagamento.calcular(pedido, ctx.regras, { hoje, pago: situacao === 'AI', freteZerado: conf.freteZerado });
    if (pg.pendencias.includes(pagamento.PENDENCIA_SEM_TIPO)) problemas.push(pagamento.PENDENCIA_SEM_TIPO);
    else avisos.push(...pg.pendencias);
    if (problemas.length) throw new Pendencia(problemas);

    const produtos = linhas.map((l, i) => ({
        sequencia: i + 1, produto: l.produto, quantidade: l.quantidade, unitario: l.unitario, desconto: 0, bruto: l.bruto, padronizado: l.padronizado, impostos: {},
    }));
    const bloqueados = await require('../../precos').bloqueio.conferir(produtos.map((p) => p.produto));
    if (bloqueados.length) throw new Pendencia(bloqueados);

    const v = vendas();
    const numero = conversao.idPedido(pedido);
    const previsao = conversao.previsaoEntrega(pedido);
    const cab = {
        FILIAL: filial, VENDEDOR: vendedor, SETOR: setor, TABELA_PRECO_ID: conf.tabelaPrecoPedido || 0,
        FORMA_PAGAMENTO: pg.forma_pagamento_id || conf.formaPagamentoPadrao || 0, TRANSPORTADORA: transportadora ? transportadora.codigo : 0,
        FRETE: conf.fretePedido || 'C', VALOR_FRETE: pg.frete, OUTRAS_DESPESAS: pg.outras_despesas, ADIC_FINANCEIRO: pg.acrescimo,
        ID_INTERNA: numero.slice(0, 30), COD_EXTERNO: Number(numero.replace(/\D/g, '').slice(0, 15)) || 0, STATUS: conf.statusSax || 0,
        WAPSTORE: 'S', MARKETPLACE: 'S', MARKETPLACE_INTERMEDIADOR_ID: intermediador || null,
        PEDIDO_PARCEIRO_PRECODE: conversao.referenciaPagamento(pedido) || null,
        ...(previsao ? { PREVISAO_ENTREGA: previsao } : {}),
        OBSERVACOES: v.paraLatin1(conversao.observacao(pedido)).slice(0, 60000),
        ENDERECO_CLI: entrega.endereco || '', NUMERO_CLI: entrega.numero || '', COMPLEMENTO_CLI: entrega.complemento || '', BAIRRO_CLI: entrega.bairro || '',
        CIDADE_CLI: entrega.cidade || '', ESTADO_CLI: entrega.estado || '', CEP_CLI: entrega.cep || '',
        CODIGO_IBGE_CLI: await codigoIbge(entrega.cidade, entrega.estado),
    };
    for (const k of ['ENDERECO_CLI', 'NUMERO_CLI', 'COMPLEMENTO_CLI', 'BAIRRO_CLI', 'CIDADE_CLI']) if (cab[k]) cab[k] = v.paraLatin1(cab[k]);
    const parcelas = pg.parcelas.map((p) => ({ parcela: p.parcela, valor: p.valor, vencimento: p.vencimento, tipo_receb: pg.tipo_recebimento_id }));
    return { situacao, cab, produtos, parcelas, avisos, transacao, pagamento: pg, dadosCli: conversao.dadosCliente(pedido, doc.documento) };
}

/**
 * Preço da loja com o IPI incluso ("Verificar o IPI"): tira o IPI do valor do item (e do desconto dele, na mesma proporção),
 * para o total com o imposto fechar com o da loja. imp: impostos calculados com o preço cheio. true = algum item mudou.
 */
function tirarIpi(produtos, imp) {
    if (!(Number(imp.cabecalho && imp.cabecalho.TOTAL_IPI) > 0)) return false;
    let mudou = false;
    for (const p of produtos) {
        const col = ((imp.produtos.get(p.sequencia) || {}).colunas) || {};
        const aliquota = Number(col.ALIQ_VAL_IPI) || 0;
        if (!(aliquota > 0) || !['00', '49', '50', '99'].includes(texto(col.CST_IPI))) continue;
        const bruto = p.bruto;
        if (col.TIPO_TRIBUT_IPI === 'V') p.bruto = r2(Math.max(0, bruto - aliquota * p.quantidade));
        else { p.bruto = r2(bruto / (1 + aliquota / 100)); p.desconto = r2(p.desconto / (1 + aliquota / 100)); }
        p.unitario = Math.round((p.bruto / p.quantidade) * 1e7) / 1e7;
        mudou = mudou || p.bruto !== bruto;
    }
    return mudou;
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
    // Desconto do pedido (cupom, forma de pagamento) rateado nos itens até fechar com o da loja
    g.ratearDesconto(m.produtos, r2(m.pagamento.desconto));
    await g.validarCodigos(m.cab, m.produtos, [], m.parcelas, erros, true);
    if (erros.length) throw new Pendencia(erros);
    const avisos = [...m.avisos];
    const usuario = Number(ctx.req && ctx.req.userId) || 0;

    const codigo = await db().transaction(async (t) => {
        const atual = await registroDo(conf.empresaId, numero, t, true);
        if (atual && Number(atual.PEDIDO_ID)) return -Number(atual.PEDIDO_ID);
        const fiscal = { transacao: m.transacao, presenca: { nfe: 2, indice: 2 }, consumidor: null };
        const calcular = () => g.calcularImpostos(null, { efetivo: m.cab, produtos: m.produtos, servicos: [], transaction: t, fiscal });
        let imp = await calcular();
        if (conf.ipiIncluso && tirarIpi(m.produtos, imp)) imp = await calcular();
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
            LIG_ID_USUARIO: usuario, TABELA: 'P', QTDE_PARCELAS: parcelas.length, OBSERVACOES2: '',
            ...m.cab, ...totais, ...imp.cabecalho, TRANSACAO: m.transacao || 0, INDICADOR_PRESENCA: 2,
            ...(conf.semFilial ? { FILIAL: 0, TRANSACAO: 0 } : {}),
        }, t);
        const errosT = [];
        await g.gravarProdutos(id, m.produtos, m.cab.TABELA_PRECO_ID, t, errosT);
        await g.gravarParcelas(id, parcelas, t, errosT);
        if (errosT.length) throw new Pendencia(errosT);
        await g.gravarImpostosItens(id, imp, t);
        for (const p of m.produtos) if (p.padronizado) await g.atualizar('pro_orca', { PADRONIZADO: p.padronizado }, { ORCAMENTO: id, SEQUENCIA: p.sequencia }, t);
        // "Separar produtos automaticamente" (SEPARAR_PRODUTOS_PEDIDO, como o desktop): quantidade separada = quantidade
        if (conf.separarProdutos) await executar(`UPDATE ${B('principal')}.pro_orca SET QTDE_SEPARADA = QUANTIDADE WHERE ORCAMENTO = :id`, { id }, t);
        await marcar(registro.ID, {
            PEDIDO_ID: id, SITUACAO: 'I', PENDENCIA: textoPendencia(avisos), MENSAGEM: avisos.join('\n') || null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
            ...visto(pedido),
        }, t);
        return id;
    });
    if (codigo < 0) return { resultado: 'sem_mudanca', pedido_id: -codigo };

    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (versao && versao.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(versao.versao).slice(0, 40) });
    const resumoLog = await gravacao().resumoParaLog(codigo).catch(() => null);
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: m.situacao === 'AI' ? 'Pedido de venda' : 'Orçamento de venda', registroId: codigo, acao: 'I', depois: resumoLog,
        descricao: `nº ${codigo} incluído pela integração Wapstore (pedido ${numero} da loja)${cliente.criado ? '; cliente cadastrado' : ''}`,
    });
    // "Enviar o estoque ao importar pedidos" (INTEGRA_ESTOQUE_IMPORTAR_PEDIDO): o estoque dos produtos vai de novo à loja
    if (conf.estoqueAoImportar) {
        await require('./fila').enfileirarProdutos(conf, m.produtos.map((p) => p.produto), { estoque: true, preco: false })
            .catch((e) => console.error('[wapstore] estoque ao importar:', e.message));
    }
    return { resultado: 'importado', pedido_id: codigo, situacao: m.situacao, cliente_criado: cliente.criado, pendencia: textoPendencia(avisos) };
}

/** Pedido que o desktop já tinha importado (antes de a empresa passar para a web): só liga a linha a ele. */
async function adotarDoDesktop(conf, pedido, registro) {
    const numero = conversao.idPedido(pedido);
    const externo = /^\d{1,15}$/.test(numero) ? Number(numero) : -1;
    const [o] = await consultar(`SELECT o.CODIGO AS codigo, o.SITUACAO AS situacao FROM ${B('principal')}.cad_orca o
        WHERE o.WAPSTORE = 'S' AND (o.ID_INTERNA = :numero OR (o.COD_EXTERNO = :externo AND IFNULL(o.ID_INTERNA, '') = '')) AND IFNULL(o.FILIAL, 0) IN (0, :empresa)
          AND NOT EXISTS (SELECT 1 FROM ${B('principal')}.pedido_wapstore w WHERE w.PEDIDO_ID = o.CODIGO)
        ORDER BY (o.SITUACAO NOT IN ('CA', 'RE')) DESC, o.CODIGO DESC LIMIT 1`, { empresa: conf.empresaId, numero: numero.slice(0, 30), externo });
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
    const pg = pagamento.calcular(pedido, ctx.regras, { hoje: (conversao.dataPedido(pedido) || horaLocal()).slice(0, 10), pago: true, freteZerado: conf.freteZerado });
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
            SITUACAO: 'I', PENDENCIA: textoPendencia(pg.pendencias.filter((x) => x !== pagamento.PENDENCIA_SEM_TIPO)), ...visto(pedido),
        }, t);
        return true;
    });
    if (!ok) return marcarImportado(registro, pedido);
    const nova = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (nova && nova.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(nova.versao).slice(0, 40) });
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: 'Pedido de venda', registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES.EA, data_pedido: '' }, depois: { situacao: v.SITUACOES.AI, data_pedido: v.dataBr(quando.data) },
        descricao: `nº ${codigo} aprovado pela integração Wapstore: pedido ${numero} aprovado na loja`,
    });
    return { resultado: 'aprovado', pedido_id: codigo };
}

async function marcarAviso(registro, pedido, aviso) {
    await marcar(registro.ID, { SITUACAO: 'I', PENDENCIA: textoPendencia([aviso]), MENSAGEM: aviso, ...visto(pedido) });
    return { resultado: 'pendencia', pedido_id: Number(registro.PEDIDO_ID), pendencia: aviso };
}
/** Cancelado na loja (decisão 6): cancela no SAX se não foi faturado nem separado; o restante vira aviso. */
async function cancelarNoSax(conf, pedido, registro, ctx) {
    const v = vendas();
    const codigo = Number(registro.PEDIDO_ID);
    const numero = conversao.idPedido(pedido);
    const quando = v.agora();
    const r = await db().transaction(async (t) => {
        const atual = await v.registroParaAcao(codigo, t);
        if (!atual) return { aviso: `Cancelado na loja, mas o pedido ${codigo} não existe mais no MaestriaTech` };
        if (['CA', 'RE'].includes(atual.situacao)) return { ja: true };
        if (!['EA', 'AI', 'AP'].includes(atual.situacao) || Number(atual.faturado) > 0) {
            return { aviso: `Cancelado na loja, mas o pedido ${codigo} já foi faturado no MaestriaTech: cancele ou devolva a nota fiscal e cancele o pedido` };
        }
        // Com "Marcar os produtos como separados" ligado, a quantidade separada nasce preenchida: vale a situação da separação
        if ((atual.separacao && atual.separacao !== 'N') || (Number(atual.separado) > 0 && !conf.separarProdutos)) {
            return { aviso: `Cancelado na loja, mas o pedido ${codigo} já teve produtos separados no MaestriaTech: estorne a separação e cancele o pedido` };
        }
        await v.executar(`UPDATE ${B('principal')}.cad_orca SET SITUACAO = 'CA', DATA_CANCELAMENTO = :data WHERE CODIGO = :codigo AND SITUACAO IN ('EA', 'AI', 'AP')`,
            { data: quando.data, codigo }, t);
        await v.gravarObservacao(codigo, Number(ctx.req && ctx.req.userId) || 0, `Motivo do cancelamento : pedido ${numero} cancelado na Wapstore`, quando, t);
        await marcar(registro.ID, { SITUACAO: 'C', PENDENCIA: null, MENSAGEM: 'Cancelado na loja e no MaestriaTech', ...visto(pedido) }, t);
        return { cancelado: true, antes: atual };
    });
    if (r.aviso) return marcarAviso(registro, pedido, r.aviso);
    if (r.ja) {
        await marcar(registro.ID, { SITUACAO: 'C', ...visto(pedido) });
        return { resultado: 'sem_mudanca', pedido_id: codigo };
    }
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: v.entidade(r.antes), registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES[r.antes.situacao], motivo: '' },
        depois: { situacao: v.SITUACOES.CA, data_cancelamento: v.dataBr(quando.data), motivo: `Pedido ${numero} cancelado na Wapstore` },
        descricao: `nº ${codigo} cancelado pela integração Wapstore (cancelado na loja)`,
    });
    return { resultado: 'cancelado', pedido_id: codigo };
}
async function marcarImportado(registro, pedido) {
    await marcar(registro.ID, { SITUACAO: 'I', ...visto(pedido) });
    return { resultado: 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) };
}

/** O pedido já foi tratado como está na loja e não precisa de nada? (registro = linha lida antes de gravar) */
function semMudanca(registro, pedido, forcar) {
    if (!registro || forcar) return false;
    const igual = texto(registro.STATUS_LOJA) === conversao.statusLoja(pedido);
    const mesmaVersao = igual && texto(registro.MODIFICADO_LOJA) === conversao.modificado(pedido);
    // Importado: só a troca de situação interessa (a data muda a cada nota e rastreio que o SAX envia)
    if (['I', 'G', 'C'].includes(registro.SITUACAO) && igual) return true;
    if (registro.SITUACAO === 'P' && mesmaVersao) return true;
    if (registro.SITUACAO === 'E' && mesmaVersao && (registro.PODE_TENTAR !== 'S' || Number(registro.TENTATIVAS) >= MAX_TENTATIVAS)) return true;
    return false;
}

/**
 * Um pedido da loja (item de `pedidos`). ctx: { http, req, forcar, regras, anterior (registro já lido) }.
 * Devolve { resultado: importado | aprovado | cancelado | pendencia | erro | sem_mudanca | ignorado, ... }.
 */
async function processarPedido(conf, pedido, ctx = {}) {
    if (!conversao.idPedido(pedido)) return { resultado: 'ignorado' };
    if (ctx.anterior !== undefined && semMudanca(ctx.anterior, pedido, ctx.forcar)) {
        return { resultado: 'sem_mudanca', pedido_id: Number(ctx.anterior.PEDIDO_ID) || null };
    }
    let registro = await registrarLeitura(conf, pedido);
    if (semMudanca(registro, pedido, ctx.forcar)) return { resultado: registro.SITUACAO === 'G' ? 'ignorado' : 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) || null };
    const situacaoLoja = conversao.situacaoDaLoja(pedido, conf);
    try {
        if (!Number(registro.PEDIDO_ID)) registro = (await adotarDoDesktop(conf, pedido, registro)) || registro;
        if (Number(registro.PEDIDO_ID)) {
            if (situacaoLoja === 'cancelado') return await cancelarNoSax(conf, pedido, registro, ctx);
            if (situacaoLoja === 'pago') return await aprovarNoSax(conf, pedido, registro, ctx);
            return await marcarImportado(registro, pedido);
        }
        const situacao = conversao.situacaoSax(situacaoLoja);
        if (!situacao) {
            await marcar(registro.ID, {
                SITUACAO: situacaoLoja === 'cancelado' ? 'C' : 'P', PENDENCIA: null, PROXIMA_TENTATIVA: null, ...visto(pedido),
                MENSAGEM: situacaoLoja === 'cancelado' ? 'Cancelado na loja: não entra no MaestriaTech'
                    : `Situação "${nomeDaSituacao(pedido)}" na loja: não é a escolhida para virar pedido ou orçamento`,
            });
            return { resultado: 'ignorado' };
        }
        const m = await montar(conf, pedido, ctx, situacao);
        return await gravarNovo(conf, pedido, registro, m, ctx);
    } catch (erro) {
        if (!(erro instanceof Pendencia)) console.error(`[wapstore] pedido ${conversao.idPedido(pedido)}:`, erro && erro.message);
        registro = (await registroDo(conf.empresaId, conversao.idPedido(pedido))) || registro;
        if (Number(registro.PEDIDO_ID)) return marcarAviso(registro, pedido, erro instanceof Pendencia ? erro.message : `Erro: ${erro.message}`);
        return registrarErro(registro, pedido, erro);
    }
}

// ------------------------------------------------------------------------------------------------- importação

function novoResumo() {
    return { lidos: 0, importados: 0, aprovados: 0, cancelados: 0, com_pendencia: 0, com_erro: 0, sem_mudanca: 0, ignorados: 0, mensagens: [] };
}
function contar(resumo, r, numero) {
    resumo.lidos += 1;
    const chave = { importado: 'importados', aprovado: 'aprovados', cancelado: 'cancelados', pendencia: 'com_pendencia', erro: 'com_erro', sem_mudanca: 'sem_mudanca', ignorado: 'ignorados' }[r.resultado];
    if (chave) resumo[chave] += 1;
    if (['importado', 'cancelado'].includes(r.resultado) && r.pendencia) resumo.com_pendencia += 1;
    if (r.pendencia && ['erro', 'pendencia', 'cancelado'].includes(r.resultado) && resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${numero}: ${r.pendencia}`);
}

/** Processa um pedido lido; a fila da loja (naFila) só é baixada quando ele foi gravado ou não precisa de mais nada. */
async function tratar(conf, pedido, ctx, resumo, { anterior = undefined, naFila = false } = {}) {
    const numero = conversao.idPedido(pedido);
    let r;
    if (anterior && semMudanca(anterior, pedido)) r = { resultado: anterior.SITUACAO === 'G' ? 'ignorado' : 'sem_mudanca', pedido_id: Number(anterior.PEDIDO_ID) || null };
    else r = await processarPedido(conf, pedido, ctx);
    contar(resumo, r, numero);
    if (naFila) await tirarDaFila(conf, numero, ctx, resumo);
    return r;
}

/** Tira da fila da loja o pedido já tratado (importado, descartado ou cancelado). Falha: fica marcado e a próxima leitura tenta de novo. */
async function tirarDaFila(conf, numero, ctx, resumo) {
    const reg = await registroDo(conf.empresaId, numero);
    if (!reg) return false;
    const tratado = ['I', 'G', 'C'].includes(reg.SITUACAO);
    if (tratado) {
        try {
            await ctx.http.chamar('DELETE', `orders/queue/${encodeURIComponent(numero)}`, { textoOk: true });
            if (reg.NA_FILA === 'S') await marcar(reg.ID, { NA_FILA: 'N' });
            return true;
        } catch (erro) {
            if (erro.configuracao || erro.desligado) throw erro;
            if (erro.status === 404) { if (reg.NA_FILA === 'S') await marcar(reg.ID, { NA_FILA: 'N' }); return true; }
            if (resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${numero}: tratado no MaestriaTech, mas continua na fila da loja (${erro.message})`);
        }
    }
    if (reg.NA_FILA !== 'S') await marcar(reg.ID, { NA_FILA: 'S' });
    return false;
}

const semRepetir = (pedidos, vistos) => pedidos.filter((p) => { const id = conversao.idPedido(p); if (!id || vistos.has(id)) return false; vistos.add(id); return true; });

/** Situações a ler: a de pedido antes. */
const situacoesParaLer = (conf) => [...new Set([conf.statusPedido, conf.statusOrcamento].filter((s) => Number(s) > 0))];

/**
 * Pela fila: lê um lote, trata, baixa os tratados e lê de novo até não vir nada novo. Os que ficam na fila (com erro)
 * aumentam o tamanho do próximo lote, para não esconderem os outros.
 */
async function lerFila(conf, status, limite, ctx, resumo, vistos, tratarUm = tratar) {
    let retidos = 0;
    for (let k = 0; k < MAX_LOTES_FILA; k += 1) {
        const r = await ctx.http.chamar('GET', 'orders/queue', { query: { status, limit: Math.min(100, limite + retidos) } });
        const lote = Array.isArray(r) ? r : ((r && r.pedidos) || []);
        const novos = semRepetir(lote.filter((p) => Number(conversao.statusLoja(p)) === Number(status)), vistos);
        if (!novos.length) return;
        const anteriores = await registrosDe(conf.empresaId, novos.map(conversao.idPedido));
        for (const p of novos) {
            await tratarUm(conf, p, ctx, resumo, { anterior: anteriores.get(conversao.idPedido(p)) || null, naFila: true });
            const reg = await registroDo(conf.empresaId, conversao.idPedido(p));
            if (reg && reg.NA_FILA === 'S') retidos += 1;
        }
    }
}

/** Lê e trata os pedidos das situações escolhidas. Falha numa situação não perde a outra. Devolve os números vistos. */
async function lerDaLoja(conf, ctx, resumo) {
    const vistos = new Set();
    const situacoes = situacoesParaLer(conf);
    let falhas = 0;
    let primeira = null;
    for (const status of situacoes) {
        try {
            if (conf.pedidoFila) { await lerFila(conf, status, conf.limitePedidos || 100, ctx, resumo, vistos); continue; }
            const r = await ctx.http.listarPaginas('orders', { status }, 'pedidos', conf.limitePedidos ? { porPagina: Math.min(100, conf.limitePedidos) } : {});
            if (r.erro) resumo.mensagens.push(`Leitura dos pedidos interrompida: ${r.erro.message}`);
            const pedidos = semRepetir(r.itens.filter((p) => Number(conversao.statusLoja(p)) === Number(status)), vistos);
            const anteriores = await registrosDe(conf.empresaId, pedidos.map(conversao.idPedido));
            for (const p of pedidos) await tratar(conf, p, ctx, resumo, { anterior: anteriores.get(conversao.idPedido(p)) || null });
        } catch (erro) {
            if (erro.configuracao || erro.desligado || erro.name === 'ErroAcesso' || erro instanceof require('./acesso').ErroAcesso) throw erro;
            falhas += 1; primeira = primeira || erro;
            resumo.mensagens.push(`Não foi possível ler os pedidos da situação ${status}: ${erro.message}`);
        }
    }
    if (falhas && falhas === situacoes.length) throw primeira;
    return vistos;
}

/** Pedidos cancelados na loja: vêm sempre pela fila (como o desktop). */
async function conferirCancelados(conf, ctx, resumo) {
    if (!conf.statusCancelado || situacoesParaLer(conf).includes(conf.statusCancelado)) return;
    await lerFila(conf, conf.statusCancelado, conf.quantidadeCancelados, ctx, resumo, new Set());
}

/** Orçamentos importados que saíram das listas: lê um a um (cada um a cada 6 horas, 30 dias) para saber se foram aprovados ou cancelados. */
async function conferirOrcamentos(conf, presentes, ctx, resumo) {
    const linhas = await consultar(`SELECT p.ID AS id, p.NUMERO AS numero, p.STATUS_LOJA AS status FROM ${B('principal')}.pedido_wapstore p
          JOIN ${B('principal')}.cad_orca o ON o.CODIGO = p.PEDIDO_ID AND o.SITUACAO = 'EA'
         WHERE p.EMPRESA_ID = :empresa AND p.SITUACAO = 'I' AND IFNULL(p.DATA_PEDIDO_LOJA, p.DATA_CADASTRO) >= DATE_SUB(NOW(), INTERVAL 30 DAY)
           AND (p.ULTIMA_CONSULTA IS NULL OR p.ULTIMA_CONSULTA < DATE_SUB(NOW(), INTERVAL 6 HOUR)) ORDER BY p.ULTIMA_CONSULTA, p.ID LIMIT 500`, { empresa: conf.empresaId });
    for (const l of linhas.filter((x) => !presentes.has(String(x.numero))).slice(0, CONSULTAS_AVULSAS)) {
        await marcar(l.id, { ULTIMA_CONSULTA: horaLocal() });
        let pedido;
        try { pedido = await lerPedido(ctx.http, l.numero); } catch (erro) { if (erro.status === 404) continue; throw erro; }
        if (!pedido || conversao.statusLoja(pedido) === texto(l.status)) continue;
        const situacao = conversao.situacaoDaLoja(pedido, conf);
        if (situacao === 'outra') {
            // Pago e já adiantado na loja (enviado, finalizado) entre uma leitura e outra
            const registro = await registroDo(conf.empresaId, l.numero);
            contar(resumo, await marcarAviso(registro, pedido, `Situação "${nomeDaSituacao(pedido)}" na loja: confira o orçamento ${registro.PEDIDO_ID} e aprove ou cancele no MaestriaTech`), l.numero);
            continue;
        }
        contar(resumo, await processarPedido(conf, pedido, ctx), l.numero);
    }
}

/** Importa os pedidos da loja (rotina ou "Sincronizar pedidos"). opcoes: { req, http (testes) }. */
async function importar(conf, { req = null, http = null } = {}) {
    if (!conf || !conf.ativo) throw new ErroImportacao('A integração Wapstore desta empresa está desligada.');
    if (conf.processadoPor !== 'WEB') throw new ErroImportacao('Os pedidos desta empresa são importados pelo MaestriaTech desktop. Para importar pelo MaestriaTech, escolha "MaestriaTech" em "Quem processa" na tela da integração.');
    if (conf.sincronizarPedidos === 'DESATIVADA') throw new ErroImportacao('A importação de pedidos está desligada na tela da integração.');
    if (!situacoesParaLer(conf).length) throw new ErroImportacao('Escolha na tela da integração as situações da loja que viram pedido ou orçamento.');
    const chave = `${prefixo()}:${conf.empresaId}`;
    if (emAndamento.has(chave)) throw new ErroImportacao('A importação de pedidos desta empresa já está em andamento. Aguarde alguns instantes.');
    emAndamento.add(chave);
    const resumo = novoResumo();
    try {
        const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'pedidos' });
        const ctx = { http: cliente, req, regras: null };
        const vistos = await lerDaLoja(conf, ctx, resumo);
        const conferir = async (nome, trabalho) => {
            try { await trabalho(); } catch (erro) { resumo.mensagens.push(`Conferência dos ${nome} interrompida: ${erro.message}`); }
        };
        await conferir('cancelados', () => conferirCancelados(conf, ctx, resumo));
        await conferir('orçamentos', () => conferirOrcamentos(conf, vistos, ctx, resumo));
        return resumo;
    } finally {
        emAndamento.delete(chave);
    }
}

/** Um pedido da loja (GET /orders/<número>), ou null. A loja responde o pedido direto ou dentro de `pedido`/`pedidos`. */
async function lerPedido(cliente, numero) {
    const r = await cliente.chamar('GET', `orders/${encodeURIComponent(numero)}`);
    const p = r && (r.numeroPedido !== undefined ? r : (r.pedido || (Array.isArray(r.pedidos) ? r.pedidos[0] : null) || (r.status && { ...r, numeroPedido: numero })));
    return p && conversao.idPedido(p) ? p : null;
}

/** Reprocessa pedidos já lidos (linhas de pedido_wapstore da mesma empresa), zerando as tentativas. */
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
            if (reg.NA_FILA === 'S') await tirarDaFila(conf, reg.NUMERO, ctx, novoResumo());
        } catch (erro) {
            resultados.push({ id: reg.ID, numero: reg.NUMERO, resultado: 'erro', pendencia: erro.message });
        }
    }
    return resultados;
}

async function rotina(empresas) {
    for (const conf of empresas) {
        if (conf.sincronizarPedidos !== 'AUTOMATICA' || !conf.acesso.apiKey) continue;
        try {
            const r = await importar(conf);
            if (r.importados || r.aprovados || r.cancelados || r.com_erro) {
                console.log(`[wapstore] empresa ${conf.empresaId}: ${r.lidos} pedido(s) lido(s), ${r.importados} importado(s), ${r.aprovados} aprovado(s), ${r.cancelados} cancelado(s), ${r.com_erro} com erro`);
            }
        } catch (erro) {
            if (!(erro instanceof ErroImportacao)) console.error(`[wapstore] pedidos da empresa ${conf.empresaId}:`, erro.message);
        }
    }
}

/** "Atualizar situação final": pedidos do último mês que chegaram à situação final na loja. Devolve { consultados, finalizados, erros }. */
async function conferirFinal(conf, { http = null, maximo = 200 } = {}) {
    const r = { consultados: 0, finalizados: 0, erros: 0 };
    if (!conf.consultarFinal || !conf.statusFinal) return r;
    const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'situacao' });
    const linhas = await consultar(`SELECT o.CODIGO AS codigo, IFNULL(w.NUMERO, o.ID_INTERNA) AS numero FROM ${B('principal')}.cad_orca o
          LEFT JOIN ${B('principal')}.pedido_wapstore w ON w.PEDIDO_ID = o.CODIGO AND w.EMPRESA_ID = :empresa
         WHERE o.WAPSTORE = 'S' AND IFNULL(o.WAPSTORE_STATUS_FINAL, 'N') <> 'S' AND o.SITUACAO NOT IN ('CA', 'RE') AND o.DATA_CADASTRO >= DATE_SUB(CURDATE(), INTERVAL 1 MONTH)
           AND (w.ID IS NOT NULL OR o.FILIAL = :empresa) AND IFNULL(w.NUMERO, o.ID_INTERNA) <> '' ORDER BY w.ULTIMA_CONSULTA, o.CODIGO LIMIT ${Number(maximo)}`, { empresa: conf.empresaId });
    for (const l of linhas) {
        r.consultados += 1;
        await executar(`UPDATE ${B('principal')}.pedido_wapstore SET ULTIMA_CONSULTA = NOW() WHERE EMPRESA_ID = :empresa AND NUMERO = :numero`, { empresa: conf.empresaId, numero: l.numero });
        try {
            const pedido = await lerPedido(cliente, l.numero);
            if (!pedido || Number(conversao.statusLoja(pedido)) !== conf.statusFinal) continue;
            await executar(`UPDATE ${B('principal')}.cad_orca SET WAPSTORE_STATUS_FINAL = 'S' WHERE CODIGO = :codigo`, l);
            r.finalizados += 1;
        } catch (erro) {
            if (!(erro.status >= 400 && erro.status < 500) || [401, 403, 429].includes(erro.status)) throw erro;
            r.erros += 1;
        }
    }
    return r;
}

async function rotinaFinal(empresas) {
    for (const conf of empresas) {
        try { await conferirFinal(conf); } catch (erro) { console.error(`[wapstore] situação final da empresa ${conf.empresaId}:`, erro.message); }
    }
}

module.exports = {
    importar, reprocessar, processarPedido, montar, resolverCliente, setorDoPedido, ajustarParcelas, tirarIpi, semMudanca, lerDaLoja, lerPedido, tirarDaFila, conferirCancelados,
    conferirOrcamentos, conferirFinal, rotina, rotinaFinal, Pendencia, ErroImportacao, SITUACOES, MAX_TENTATIVAS, ESPERAS_MINUTOS, textoPendencia,
};
