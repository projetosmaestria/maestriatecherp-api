const { QueryTypes } = require('sequelize');
const conversao = require('./conversao');
const pagamento = require('./pagamento');

/*
 * Magento 2 — importação dos pedidos da loja (etapa 2; levantamento e decisões em docs/integracao_magento2/).
 *
 * Leitura: incremental pelo updated_at desde integracao_magento2.ULTIMA_LEITURA_PEDIDOS menos FOLGA_MINUTOS (sem leitura
 * anterior: os últimos DIAS_INICIAIS dias), paginada (cliente_http.listarTodos, ordem updated_at), só das lojas (store
 * views) do site (website) da empresa. Depois de cada página a última leitura avança até o maior updated_at lido.
 *
 * Controle: cada pedido lido vira uma linha de principal.pedido_magento2 (única por empresa + entity_id), ligada ao
 * cad_orca por PEDIDO_ID. NUNCA se procura o pedido pelo cad_orca.ID_INTERNA (outros canais usam o mesmo formato).
 *   SITUACAO  P aguardando · I importado (com ou sem pendência) · E com erro (não gravado; até MAX_TENTATIVAS
 *             automáticas com espera crescente) · G descartado pelo usuário · C cancelado
 *   PENDENCIA texto para o usuário. Em E impede a gravação (item não encontrado, SKU ambíguo, sem CPF...); em I é só
 *             um aviso (método de pagamento sem de-para, total diferente, cancelado na loja depois de faturado...).
 *
 * Situação (decisão do usuário, 19/11/2026): pago → pedido aprovado (AI); pendente de pagamento → orçamento (EA);
 * orçamento que depois é pago → AI, se ainda não foi faturado nem alterado no SAX (versão do pedido igual à gravada na
 * importação, services/vendas/pedido_versao.js); cancelado na loja → cancela no SAX o orçamento ou pedido não faturado
 * nem separado (as mesmas colunas da ação "Cancelar" da tela de Vendas); já faturado/separado → pendência.
 *
 * Gravação: as peças da gravação única do pedido (controllers/vendas/pedido_venda_gravacao.js `interno`, como o iFood),
 * numa transação: cad_orca + pro_orca + par_orca, impostos pelo serviço de tributação (calcularImpostos), códigos
 * conferidos, auditoria. O pedido nunca é gravado pela metade: qualquer pendência que impede vem antes da transação.
 * O cliente é cadastrado antes (pelo serviço de clientes, services/geral/cliente.js), como o desktop.
 *
 * Trava: só empresas com integracao_magento2.ATIVO = 'S' e PROCESSADO_POR = 'WEB' (o desktop pula essas); uma importação
 * por empresa por vez neste processo, e a linha do pedido é travada (FOR UPDATE) na gravação contra outra instância.
 */

const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const FOLGA_MINUTOS = 10;
const DIAS_INICIAIS = Number(process.env.MAGENTO2_PEDIDOS_DIAS_INICIAIS) || 3;
const SITUACOES = { P: 'Aguardando', I: 'Importado', E: 'Com erro', G: 'Descartado', C: 'Cancelado' };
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

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const emAndamento = new Set();

// ------------------------------------------------------------------------------------------------- dependências

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const prefixo = () => require('../../../utils/banco_empresa').prefixo();
const gravacao = () => require('../../../controllers/vendas/pedido_venda_gravacao').interno;
const vendas = () => require('../../../controllers/vendas/pedido_venda').interno;
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'MaestriaTech MAGENTO2' };

function agoraUtc(somaMin = 0) {
    const d = new Date(Date.now() + somaMin * 60000);
    return d.toISOString().slice(0, 19).replace('T', ' ');
}
const menosMinutos = (data, min) => new Date(Date.parse(`${data.replace(' ', 'T')}Z`) - min * 60000).toISOString().slice(0, 19).replace('T', ' ');

// ------------------------------------------------------------------------------------------------- pedido_magento2

async function registroDo(empresaId, entityId, transaction = null, travar = false) {
    const [l] = await consultar(`SELECT ID, EMPRESA_ID, ENTITY_ID, INCREMENT_ID, PEDIDO_ID, SITUACAO, PENDENCIA, TENTATIVAS, VERSAO_PEDIDO,
            DATE_FORMAT(UPDATED_AT_MAGENTO, '%Y-%m-%d %H:%i:%s') AS UPDATED_AT_MAGENTO,
            IF(PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW(), 'S', 'N') AS PODE_TENTAR
          FROM ${B('principal')}.pedido_magento2 WHERE EMPRESA_ID = :empresa AND ENTITY_ID = :entity ${travar ? 'FOR UPDATE' : ''}`,
    { empresa: Number(empresaId), entity: Number(entityId) }, transaction);
    return l || null;
}

/** Cria (se preciso) e atualiza os dados da loja na linha do pedido; devolve a linha. */
async function registrarLeitura(conf, pedido, documento = '') {
    const r = conversao.resumo(pedido, { documento });
    const repl = {
        empresa: conf.empresaId, entity: Number(pedido.entity_id), increment: String(pedido.increment_id || '').slice(0, 50),
        status: String(pedido.status || '').slice(0, 50), state: String(pedido.state || '').slice(0, 30),
        metodo: String((pedido.payment && pedido.payment.method) || '').slice(0, 100) || null, updated: conversao.dataLoja(pedido.updated_at),
        criado: conversao.dataLoja(pedido.created_at), nome: String(r.cliente.nome || '').slice(0, 100) || null, doc: r.cliente.documento || null,
        total: r2(pedido.grand_total), resumo: JSON.stringify(r),
    };
    await executar(`INSERT INTO ${B('principal')}.pedido_magento2 (EMPRESA_ID, ENTITY_ID, INCREMENT_ID, STATUS_MAGENTO, STATE_MAGENTO, METODO_PAGAMENTO,
            UPDATED_AT_MAGENTO, DATA_PEDIDO_MAGENTO, CLIENTE_NOME, CLIENTE_DOCUMENTO, VALOR_TOTAL, RESUMO, SITUACAO, TENTATIVAS, DATA_CADASTRO)
        VALUES (:empresa, :entity, :increment, :status, :state, :metodo, :updated, :criado, :nome, :doc, :total, :resumo, 'P', 0, NOW())
        ON DUPLICATE KEY UPDATE INCREMENT_ID = VALUES(INCREMENT_ID), STATUS_MAGENTO = VALUES(STATUS_MAGENTO), STATE_MAGENTO = VALUES(STATE_MAGENTO),
            METODO_PAGAMENTO = VALUES(METODO_PAGAMENTO), DATA_PEDIDO_MAGENTO = VALUES(DATA_PEDIDO_MAGENTO), CLIENTE_NOME = VALUES(CLIENTE_NOME),
            CLIENTE_DOCUMENTO = IFNULL(VALUES(CLIENTE_DOCUMENTO), CLIENTE_DOCUMENTO), VALOR_TOTAL = VALUES(VALOR_TOTAL), RESUMO = VALUES(RESUMO)`, repl);
    return registroDo(conf.empresaId, pedido.entity_id);
}

async function marcar(id, campos, transaction = null) {
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_magento2 SET ${sets.join(', ')}, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { ...campos, id }, transaction);
}

const textoPendencia = (lista) => {
    const t = [...new Set(lista.filter(Boolean))].join(' · ');
    return t ? (t.length > 200 ? `${t.slice(0, 197)}...` : t) : null;
};

/** Pedido com erro: até MAX_TENTATIVAS automáticas, com espera crescente; depois só manual (Reprocessar). */
async function registrarErro(registro, pedido, erro) {
    const tentativas = Math.min(255, (Number(registro.TENTATIVAS) || 0) + 1);
    const espera = ESPERAS_MINUTOS[tentativas - 1];
    const lista = erro instanceof Pendencia ? erro.lista : [`Erro ao importar: ${erro && erro.message ? erro.message : erro}`];
    await marcar(registro.ID, {
        SITUACAO: 'E', PENDENCIA: textoPendencia(lista), MENSAGEM: lista.join('\n').slice(0, 5000), TENTATIVAS: tentativas,
        PROXIMA_TENTATIVA: tentativas < MAX_TENTATIVAS && espera ? agoraUtcLocal(espera) : null,
        UPDATED_AT_MAGENTO: conversao.dataLoja(pedido.updated_at),
    });
    return { resultado: 'erro', pendencia: textoPendencia(lista) };
}

// Horário local do banco (NOW() do MySQL) para a próxima tentativa
function agoraUtcLocal(somaMin) {
    const d = new Date(Date.now() + somaMin * 60000);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ------------------------------------------------------------------------------------------------- cadastros do pedido

/** SKUs → produtos da empresa (produto_magento2_ids). Devolve { porSku: Map(sku → produto), problemas: [] }. */
async function produtosDosSkus(empresaId, itens) {
    const skus = [...new Set(itens.map((i) => i.sku).filter(Boolean))];
    const problemas = [];
    const porSku = new Map();
    const linhas = skus.length ? await consultar(`SELECT DISTINCT i.MAGENTO2_ID AS sku, i.PRODUTO_ID AS produto, IFNULL(p.ATIVO, 'S') AS ativo
            FROM ${B('publico')}.produto_magento2_ids i JOIN ${B('publico')}.cad_prod p ON p.CODIGO = i.PRODUTO_ID
           WHERE i.EMPRESA_ID = :empresa AND i.MAGENTO2_ID IN (:skus)`, { empresa: Number(empresaId), skus }) : [];
    for (const i of itens) {
        if (!i.sku) { problemas.push(`Item "${i.nome}" sem SKU na loja`); continue; }
        if (porSku.has(i.sku)) continue;
        const achados = [...new Set(linhas.filter((l) => String(l.sku) === i.sku).map((l) => Number(l.produto)))];
        if (!achados.length) problemas.push(`Produto não encontrado: SKU ${i.sku} (${i.nome}) — ligue o SKU ao produto em Integrações > Magento 2 do cadastro do produto`);
        else if (achados.length > 1) problemas.push(`SKU ${i.sku} ligado a mais de um produto (${achados.join(', ')}) — deixe o SKU em um produto só`);
        else porSku.set(i.sku, achados[0]);
    }
    return { porSku, problemas };
}

/** Serviço padronizado (bundle) pelo SKU do pai; 0 quando não ligado (os itens entram assim mesmo). */
async function padronizadosDosSkus(empresaId, skus) {
    if (!skus.length) return new Map();
    const linhas = await consultar(`SELECT MAGENTO2_ID AS sku, MIN(PADRONIZADO_ID) AS id FROM ${B('principal')}.padronizado_magento2_ids
        WHERE EMPRESA_ID = :empresa AND MAGENTO2_ID IN (:skus) GROUP BY MAGENTO2_ID HAVING COUNT(DISTINCT PADRONIZADO_ID) = 1`, { empresa: Number(empresaId), skus });
    return new Map(linhas.map((l) => [String(l.sku), Number(l.id)]));
}

/** Vendedor: o do de-para do desktop (vendedores_sax_magento2: nome/código da loja) ou o padrão da integração. */
async function vendedorDoPedido(conf, pedido) {
    const chaves = conversao.chavesDaLoja(pedido);
    if (chaves.length && conf.id) {
        const [v] = await consultar(`SELECT v.USUARIO_ID AS codigo FROM ${B('principal')}.vendedores_sax_magento2 v
            JOIN ${B('publico')}.cad_vend c ON c.CODIGO = v.USUARIO_ID
           WHERE v.INTEGRACAO_MAGENTO2_ID = :integracao AND TRIM(v.MAGENTO2_ID) IN (:chaves) ORDER BY v.ID LIMIT 1`, { integracao: conf.id, chaves });
        if (v) return Number(v.codigo);
    }
    return Number(conf.vendedorPadrao) || 0;
}

/** Setor de estoque: o da integração ou o 1º setor de estoque da integração (integracao_magento2_setor_est). */
async function setorDoPedido(conf) {
    if (conf.setorPedido) return conf.setorPedido;
    if (!conf.id) return 0;
    const [s] = await consultar(`SELECT SETOR_ESTOQUE_ID AS setor FROM ${B('principal')}.integracao_magento2_setor_est
        WHERE INTEGRACAO_MAGENTO2_ID = :integracao ORDER BY ID LIMIT 1`, { integracao: conf.id });
    return s ? Number(s.setor) || 0 : 0;
}

/**
 * Transportadora: pelo estado de entrega (fornecedor_magento2_estados, com "transportadora por estado" do desktop e se a
 * tabela existir), pelo método de envio da loja (cad_forn.MAGENTO2_ID, como o desktop) ou a padrão da integração.
 */
async function transportadoraDoPedido(conf, pedido) {
    const f = conversao.frete(pedido);
    const uf = (conversao.endereco(conversao.enderecoEntrega(pedido)) || {}).estado || '';
    if (conf.transportadoraPorEstado && uf) {
        try {
            const [t] = await consultar(`SELECT f.FORNECEDOR_ID AS codigo FROM ${B('publico')}.fornecedor_magento2_estados f
                WHERE UPPER(TRIM(f.ESTADO)) = :uf ORDER BY f.FORNECEDOR_ID LIMIT 1`, { uf });
            if (t) return Number(t.codigo);
        } catch (e) { /* tabela do desktop ausente nesta base */ }
    }
    if (f.metodo) {
        const metodos = [...new Set([f.metodo, f.metodo.split('_')[0]])];
        const [t] = await consultar(`SELECT CODIGO AS codigo FROM ${B('publico')}.cad_forn WHERE TRIM(MAGENTO2_ID) IN (:metodos) ORDER BY (TRIM(MAGENTO2_ID) = :metodo) DESC, CODIGO LIMIT 1`,
            { metodos, metodo: f.metodo });
        if (t) return Number(t.codigo);
    }
    return Number(conf.transportadoraPadrao) || 0;
}

async function codigoIbge(cidade, uf) {
    if (!cidade || !UF_CODIGO[uf]) return '';
    const semAcento = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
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
 * do cadastro estiver vazio, e então todo junto). Novo: cadastrado pelo serviço de clientes. Visitante é aceito.
 */
async function resolverCliente(dados, req) {
    const auditoria = require('../../../utils/auditoria');
    const digitos = dados.doc.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
    const achados = await consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, TRIM(APELIDO) AS apelido, TRIM(CPF) AS doc, TRIM(EMAIL) AS email,
            TRIM(TELEFONE_COM) AS telefone, TRIM(CELULAR) AS celular, TRIM(ENDERECO) AS endereco, TRIM(NUMERO) AS numero, TRIM(COMPLEMENTO) AS complemento,
            TRIM(BAIRRO) AS bairro, TRIM(CIDADE) AS cidade, TRIM(ESTADO) AS estado, TRIM(CEP) AS cep, IFNULL(ATIVO, 'S') AS ativo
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
                descricao: `${atual.apelido || atual.nome}: dados vazios preenchidos pelo pedido da loja Magento 2`,
            });
        }
        return { codigo: Number(atual.codigo), criado: false, atualizado: Object.keys(novos).length > 0 };
    }
    const Cliente = require('../../../models/geral/cliente');
    const regras = await require('../../../utils/parametros_cliente').regras().catch(() => ({}));
    const novo = {
        tipo: dados.tipo, nome: dados.nome, apelido: dados.apelido, doc: dados.doc, rg: dados.tipo === 'J' ? 'ISENTO' : '', email: dados.email,
        telefone: dados.telefone, celular: dados.celular, endereco: dados.endereco, numero: dados.numero, complemento: dados.complemento, bairro: dados.bairro,
        cidade: dados.cidade, estado: dados.estado, cep: dados.cep, codigo_ibge: await codigoIbge(dados.cidade, dados.estado), pais: '1058', ativo: 'S',
        consumidor_final: dados.tipo === 'F' ? 'S' : (regras.consumidor_final_padrao ? 'S' : 'N'), indicador_presenca: 2,
        observacoes: '', obs_bancaria: '', obs_comercial1: '', obs_comercial2: '', obs_comercial3: '', obs_pessoal: '', subregioes: [], contatos: [],
    };
    // Campos obrigatórios do model que não vieram: vazio ou 0, como a tela de clientes grava
    for (const [nome, attr] of Object.entries((Cliente && Cliente.rawAttributes) || {})) {
        if (nome === 'codigo' || attr.allowNull !== false || novo[nome] !== undefined) continue;
        novo[nome] = /INT|DECIMAL|FLOAT|DOUBLE/.test(String(attr.type && attr.type.key)) ? 0 : '';
    }
    const criado = await require('../../geral/cliente').create(novo);
    const codigo = Number(criado && criado.codigo);
    await auditoria.registrar(reqSistema(req), {
        tabela: 'cad_clie', entidade: 'Cliente', registroId: codigo, acao: 'I', antes: null,
        depois: Object.fromEntries(Object.keys(ROTULOS_CLIENTE).map((k) => [k, novo[k]])), rotulos: ROTULOS_CLIENTE,
        descricao: `${dados.apelido || dados.nome}: cadastrado pelo pedido da loja Magento 2${dados.visitante ? ' (compra sem conta na loja)' : ''}`,
    });
    return { codigo, criado: true, atualizado: false };
}

// ------------------------------------------------------------------------------------------------- montagem e gravação

/** Parcelas recalculadas para o total do SAX (mesmas datas, valores iguais, resto na última). */
function ajustarParcelas(parcelas, total) {
    if (!parcelas.length) return parcelas;
    const q = parcelas.length;
    const base = Math.floor((total / q) * 100) / 100;
    return parcelas.map((p, i) => ({ ...p, valor: i === q - 1 ? r2(total - base * (q - 1)) : base }));
}

/**
 * Tudo o que o pedido precisa antes de gravar. Pendências que impedem a gravação viram Pendencia (bloqueia); as que só
 * avisam vão em `avisos`. Não grava nada (o cliente é resolvido por último, só com o resto em ordem).
 */
async function montar(conf, pedido, ctx) {
    const problemas = [];
    const avisos = [];
    let clienteLoja = null;
    let doc = conversao.documentoDoPedido(pedido, null, conf.atributoDocumento);
    if (!doc.documento && Number(pedido.customer_id) && ctx.http) {
        try { clienteLoja = await ctx.http.chamar('GET', `customers/${Number(pedido.customer_id)}`); } catch (e) { clienteLoja = null; }
        doc = conversao.documentoDoPedido(pedido, clienteLoja, conf.atributoDocumento);
    }
    if (!doc.documento) {
        problemas.push(doc.invalido ? `CPF/CNPJ inválido no pedido da loja (${doc.invalido})`
            : `Pedido sem CPF/CNPJ (procurado no pedido, no endereço e no atributo "${conf.atributoDocumento || 'cpf'}" do cliente na loja)`);
    }
    const itens = conversao.itens(pedido);
    if (!itens.length) problemas.push('Pedido sem produtos');
    const { porSku, problemas: pSku } = await produtosDosSkus(conf.empresaId, itens);
    problemas.push(...pSku);
    const vendedor = await vendedorDoPedido(conf, pedido);
    if (!vendedor) problemas.push('Sem vendedor: configure o vendedor padrão na integração (ou o vendedor da loja no MaestriaTech desktop)');
    const setor = await setorDoPedido(conf);
    if (!setor) problemas.push('Sem setor de estoque: configure o setor dos pedidos na integração');
    const situacaoLoja = conversao.situacaoDaLoja(pedido);
    const situacao = conversao.situacaoSax(situacaoLoja);
    const transacao = await require('../../fiscal/tributacao/transacao_venda').codigoDoParametro(conf.empresaId);
    if (situacao === 'AI' && !transacao) problemas.push('Pedido pago sem transação de venda: preencha a transação padrão em Empresas > Parâmetros da empresa > Vendas');
    if (!ctx.regras) ctx.regras = await pagamento.regrasDaEmpresa(conf.empresaId, { configuracao: conf });
    const pg = pagamento.calcular(pedido, ctx.regras, { hoje: (conversao.dataLoja(pedido.created_at) || agoraUtc()).slice(0, 10) });
    if (pg.pendencias.includes(pagamento.PENDENCIA_SEM_TIPO)) problemas.push(pagamento.PENDENCIA_SEM_TIPO);
    else avisos.push(...pg.pendencias);
    if (problemas.length) throw new Pendencia(problemas);

    const produtos = itens.map((it, i) => ({
        sequencia: i + 1, produto: porSku.get(it.sku), quantidade: it.quantidade, unitario: it.unitario, desconto: it.desconto,
        bruto: r2(it.quantidade * it.unitario), impostos: {}, bundle: it.bundle,
    }));
    const padronizados = await padronizadosDosSkus(conf.empresaId, [...new Set(itens.filter((i) => i.bundle).map((i) => i.bundle.sku))]);
    const bloqueados = await require('../../precos').bloqueio.conferir(produtos.map((p) => p.produto));
    if (bloqueados.length) throw new Pendencia(bloqueados);

    const dadosCli = conversao.dadosCliente(pedido, clienteLoja, doc.documento);
    const entrega = conversao.endereco(conversao.enderecoEntrega(pedido)) || conversao.endereco(pedido.billing_address) || {};
    const f = conversao.frete(pedido);
    const transportadora = await transportadoraDoPedido(conf, pedido);
    const cab = {
        FILIAL: conf.empresaId, VENDEDOR: vendedor, SETOR: setor, TABELA_PRECO_ID: conf.tabelaPrecoPedido || 0,
        FORMA_PAGAMENTO: pg.forma_pagamento_id || conf.formaPagamentoPadrao || 0, TRANSPORTADORA: transportadora, FRETE: conf.fretePedido || 'C',
        VALOR_FRETE: f.valor, OUTRAS_DESPESAS: pg.outras_despesas, ADIC_FINANCEIRO: pg.acrescimo,
        ID_INTERNA: String(pedido.increment_id || '').slice(0, 30), MAGENTO2: 'S', MAGENTO2_ID: Number(pedido.entity_id), MARKETPLACE: 'S',
        DATA_ATUALIZACAO_INTEGRACAO: conversao.dataLoja(pedido.updated_at),
        OBSERVACOES: vendas().paraLatin1(`Pedido ${pedido.increment_id} da loja Magento 2${f.descricao ? ` - envio: ${f.descricao}` : ''}`).slice(0, 60000),
        ENDERECO_CLI: entrega.endereco || '', NUMERO_CLI: entrega.numero || '', COMPLEMENTO_CLI: entrega.complemento || '', BAIRRO_CLI: entrega.bairro || '',
        CIDADE_CLI: entrega.cidade || '', ESTADO_CLI: entrega.estado || '', CEP_CLI: entrega.cep || '',
        CODIGO_IBGE_CLI: await codigoIbge(entrega.cidade, entrega.estado),
    };
    for (const k of ['ENDERECO_CLI', 'NUMERO_CLI', 'COMPLEMENTO_CLI', 'BAIRRO_CLI', 'CIDADE_CLI', 'NOME_CLIENTE_ENTREGA']) if (cab[k]) cab[k] = vendas().paraLatin1(cab[k]);
    const parcelas = pg.parcelas.map((p) => ({ parcela: p.parcela, valor: p.valor, vencimento: p.vencimento, tipo_receb: pg.tipo_recebimento_id }));
    return { situacao, situacaoLoja, cab, produtos, parcelas, padronizados, avisos, transacao, pagamento: pg, dadosCli };
}

/** Grava o pedido novo (cliente antes; cad_orca, itens, parcelas e impostos numa transação). */
async function gravarNovo(conf, pedido, registro, m, ctx) {
    const g = gravacao();
    const v = vendas();
    const cliente = await resolverCliente(m.dadosCli, ctx.req);
    m.cab.CLIENTE = cliente.codigo;
    const quando = v.agora();
    // Valores iniciais dos parâmetros (tipo de pedido padrão, validade do orçamento...)
    await require('../../../controllers/vendas/pedido_venda_parametros').preencherPadroes({}, { cab: m.cab, parcelas: m.parcelas, os: false, dataCadastro: quando.data, paraLatin1: v.paraLatin1 });
    const erros = [];
    // Desconto da loja: o dos itens ou, se maior, o do pedido (regra de carrinho), rateado nos itens como o desktop grava
    g.ratearDesconto(m.produtos, Math.max(r2(m.produtos.reduce((s, p) => s + p.desconto, 0)), r2(m.pagamento.desconto)));
    await g.validarCodigos(m.cab, m.produtos, [], m.parcelas, erros, true);
    if (erros.length) throw new Pendencia(erros);
    const avisos = [...m.avisos];
    const usuario = Number(ctx.req && ctx.req.userId) || 0;

    const codigo = await db().transaction(async (t) => {
        const atual = await registroDo(conf.empresaId, pedido.entity_id, t, true);
        if (atual && Number(atual.PEDIDO_ID)) return -Number(atual.PEDIDO_ID); // outra execução já gravou
        const imp = await g.calcularImpostos(null, {
            efetivo: m.cab, produtos: m.produtos, servicos: [], transaction: t,
            fiscal: { transacao: m.transacao, presenca: { nfe: 2, indice: 2 }, consumidor: null },
        });
        const totais = { ...g.totais(m.produtos, []), TOTAL_GERAL: r2(imp.totalGeral) };
        let parcelas = m.parcelas;
        const soma = r2(parcelas.reduce((s, p) => s + p.valor, 0));
        if (Math.abs(soma - totais.TOTAL_GERAL) > 0.05) {
            avisos.push(`Total no MaestriaTech (${totais.TOTAL_GERAL.toFixed(2).replace('.', ',')}) diferente do total da loja (${soma.toFixed(2).replace('.', ',')}): confira os impostos e as parcelas`);
            parcelas = ajustarParcelas(parcelas, totais.TOTAL_GERAL);
        }
        const aprovado = m.situacao === 'AI';
        const id = await g.inserir('cad_orca', {
            TIPO: '1', SITUACAO: m.situacao, DATA_CADASTRO: quando.data, HORA_CADASTRO: quando.hora,
            ...(aprovado ? { DATA_PEDIDO: quando.data, HORA_PEDIDO: quando.hora, DATA_APROV: quando.data, HORA_APROV: quando.hora } : {}),
            LIG_ID_USUARIO: usuario, TABELA: 'P', STATUS: 0, QTDE_PARCELAS: parcelas.length, OBSERVACOES: '', OBSERVACOES2: '',
            ...m.cab, ...totais, ...imp.cabecalho, TRANSACAO: m.transacao || 0,
        }, t);
        const errosT = [];
        await g.gravarProdutos(id, m.produtos, m.cab.TABELA_PRECO_ID, t, errosT);
        await g.gravarParcelas(id, parcelas, t, errosT);
        if (errosT.length) throw new Pendencia(errosT);
        await g.gravarImpostosItens(id, imp, t);
        for (const p of m.produtos) {
            const pad = p.bundle ? m.padronizados.get(p.bundle.sku) : 0;
            if (pad) await g.atualizar('pro_orca', { PADRONIZADO: pad }, { ORCAMENTO: id, SEQUENCIA: p.sequencia }, t);
        }
        await marcar(registro.ID, {
            PEDIDO_ID: id, SITUACAO: 'I', PENDENCIA: textoPendencia(avisos), MENSAGEM: avisos.join('\n') || null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
            UPDATED_AT_MAGENTO: conversao.dataLoja(pedido.updated_at),
        }, t);
        return id;
    });
    if (codigo < 0) return { resultado: 'sem_mudanca', pedido_id: -codigo };

    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (versao && versao.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(versao.versao).slice(0, 40) });
    const resumoLog = await gravacao().resumoParaLog(codigo).catch(() => null);
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: m.situacao === 'AI' ? 'Pedido de venda' : 'Orçamento de venda', registroId: codigo, acao: 'I', depois: resumoLog,
        descricao: `nº ${codigo} incluído pela integração Magento 2 (pedido ${pedido.increment_id} da loja)${cliente.criado ? '; cliente cadastrado' : ''}`,
    });
    return { resultado: 'importado', pedido_id: codigo, situacao: m.situacao, cliente_criado: cliente.criado, pendencia: textoPendencia(avisos) };
}

/** Orçamento (EA) importado que foi pago na loja: vira pedido aprovado, se não foi alterado no SAX. */
async function aprovarNoSax(conf, pedido, registro, ctx) {
    const v = vendas();
    const codigo = Number(registro.PEDIDO_ID);
    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    const alterado = !versao || !registro.VERSAO_PEDIDO || versao.versao !== registro.VERSAO_PEDIDO;
    const r = await v.registroParaAcao(codigo);
    if (!r) return marcarAviso(registro, pedido, `Pago na loja, mas o orçamento ${codigo} não existe mais no MaestriaTech`);
    if (r.situacao !== 'EA') return marcarImportado(registro, pedido);
    if (alterado) return marcarAviso(registro, pedido, `Pago na loja, mas o orçamento ${codigo} foi alterado no MaestriaTech depois da importação: aprove-o pela tela de Orçamentos`);
    if (!ctx.regras) ctx.regras = await pagamento.regrasDaEmpresa(conf.empresaId, { configuracao: conf });
    const pg = pagamento.calcular(pedido, ctx.regras, { hoje: (conversao.dataLoja(pedido.created_at) || agoraUtc()).slice(0, 10) });
    const quando = v.agora();
    const resultado = await db().transaction(async (t) => {
        const atual = await v.registroParaAcao(codigo, t);
        if (!atual || atual.situacao !== 'EA') return false;
        await v.executar(`UPDATE ${B('principal')}.cad_orca SET SITUACAO = 'AI', DATA_PEDIDO = :data, HORA_PEDIDO = :hora, DATA_APROV = :data, HORA_APROV = :hora
            WHERE CODIGO = :codigo AND SITUACAO = 'EA'`, { data: quando.data, hora: quando.hora, codigo }, t);
        // Parcelas pelo pagamento confirmado (ex.: boleto pago vira à vista), com o mesmo total do SAX
        const [tot] = await consultar(`SELECT TOTAL_GERAL AS total FROM ${B('principal')}.cad_orca WHERE CODIGO = :codigo`, { codigo }, t);
        const parcelas = ajustarParcelas(pg.parcelas.map((p) => ({ parcela: p.parcela, valor: p.valor, vencimento: p.vencimento, tipo_receb: pg.tipo_recebimento_id })), r2(tot && tot.total));
        const erros = [];
        if (pg.tipo_recebimento_id) await gravacao().gravarParcelas(codigo, parcelas, t, erros);
        await marcar(registro.ID, { SITUACAO: 'I', PENDENCIA: textoPendencia(pg.pendencias.filter((x) => x !== pagamento.PENDENCIA_SEM_TIPO)), UPDATED_AT_MAGENTO: conversao.dataLoja(pedido.updated_at) }, t);
        return true;
    });
    if (!resultado) return marcarImportado(registro, pedido);
    const nova = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (nova && nova.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(nova.versao).slice(0, 40) });
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: 'Pedido de venda', registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES.EA, data_pedido: '' }, depois: { situacao: v.SITUACOES.AI, data_pedido: v.dataBr(quando.data) },
        descricao: `nº ${codigo} aprovado pela integração Magento 2: pedido ${pedido.increment_id} pago na loja`,
    });
    return { resultado: 'aprovado', pedido_id: codigo };
}

/** Cancelado na loja: cancela no SAX o que não foi faturado nem separado; senão, pendência. */
async function cancelarNoSax(conf, pedido, registro, ctx) {
    const v = vendas();
    const codigo = Number(registro.PEDIDO_ID);
    const quando = v.agora();
    const r = await db().transaction(async (t) => {
        const atual = await v.registroParaAcao(codigo, t);
        if (!atual) return { aviso: `Cancelado na loja, mas o pedido ${codigo} não existe mais no MaestriaTech` };
        if (['CA', 'RE'].includes(atual.situacao)) return { ja: true };
        if (!['EA', 'AI', 'AP'].includes(atual.situacao) || Number(atual.faturado) > 0) {
            return { aviso: `Cancelado na loja, mas o pedido ${codigo} já foi faturado no MaestriaTech: cancele ou devolva a nota fiscal e cancele o pedido` };
        }
        if ((atual.separacao && atual.separacao !== 'N') || Number(atual.separado) > 0) {
            return { aviso: `Cancelado na loja, mas o pedido ${codigo} já teve produtos separados no MaestriaTech: estorne a separação e cancele o pedido` };
        }
        await v.executar(`UPDATE ${B('principal')}.cad_orca SET SITUACAO = 'CA', DATA_CANCELAMENTO = :data WHERE CODIGO = :codigo AND SITUACAO IN ('EA', 'AI', 'AP')`,
            { data: quando.data, codigo }, t);
        await v.gravarObservacao(codigo, Number(ctx.req && ctx.req.userId) || 0, `Motivo do cancelamento : pedido ${pedido.increment_id} cancelado na loja Magento 2`, quando, t);
        await marcar(registro.ID, { SITUACAO: 'C', PENDENCIA: null, UPDATED_AT_MAGENTO: conversao.dataLoja(pedido.updated_at) }, t);
        return { cancelado: true, antes: atual };
    });
    if (r.aviso) return marcarAviso(registro, pedido, r.aviso);
    if (r.ja) {
        await marcar(registro.ID, { SITUACAO: 'C', UPDATED_AT_MAGENTO: conversao.dataLoja(pedido.updated_at) });
        return { resultado: 'sem_mudanca', pedido_id: codigo };
    }
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: v.entidade(r.antes), registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES[r.antes.situacao], motivo: '' },
        depois: { situacao: v.SITUACOES.CA, data_cancelamento: v.dataBr(quando.data), motivo: `Pedido ${pedido.increment_id} cancelado na loja Magento 2` },
        descricao: `nº ${codigo} cancelado pela integração Magento 2 (cancelado na loja)`,
    });
    return { resultado: 'cancelado', pedido_id: codigo };
}

async function marcarAviso(registro, pedido, aviso) {
    await marcar(registro.ID, { SITUACAO: 'I', PENDENCIA: textoPendencia([aviso]), MENSAGEM: aviso, UPDATED_AT_MAGENTO: conversao.dataLoja(pedido.updated_at) });
    return { resultado: 'pendencia', pedido_id: Number(registro.PEDIDO_ID), pendencia: aviso };
}
async function marcarImportado(registro, pedido) {
    await marcar(registro.ID, { SITUACAO: 'I', UPDATED_AT_MAGENTO: conversao.dataLoja(pedido.updated_at) });
    return { resultado: 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) };
}

/**
 * Um pedido da loja. ctx: { http (cliente da loja), req (usuário da importação manual; null na rotina), forcar, regras }.
 * Devolve { resultado: importado | aprovado | cancelado | pendencia | erro | sem_mudanca | ignorado, ... }.
 */
async function processarPedido(conf, pedido, ctx = {}) {
    let registro = await registrarLeitura(conf, pedido, conversao.documentoDoPedido(pedido, null, conf.atributoDocumento).documento);
    const alteradoEm = conversao.dataLoja(pedido.updated_at);
    if (!ctx.forcar && ['I', 'C', 'G'].includes(registro.SITUACAO) && registro.UPDATED_AT_MAGENTO && registro.UPDATED_AT_MAGENTO === alteradoEm) {
        return { resultado: 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) || null };
    }
    if (registro.SITUACAO === 'G' && !ctx.forcar) return { resultado: 'ignorado' };
    // Com erro e sem mudança na loja: só na hora da nova tentativa (ou pelo Reprocessar)
    if (!ctx.forcar && registro.SITUACAO === 'E' && registro.UPDATED_AT_MAGENTO === alteradoEm && registro.PODE_TENTAR !== 'S') {
        return { resultado: 'sem_mudanca', pedido_id: null };
    }
    const situacaoLoja = conversao.situacaoDaLoja(pedido);
    try {
        if (Number(registro.PEDIDO_ID)) {
            if (situacaoLoja === 'cancelado') return await cancelarNoSax(conf, pedido, registro, ctx);
            if (situacaoLoja === 'pago') return await aprovarNoSax(conf, pedido, registro, ctx);
            return await marcarImportado(registro, pedido);
        }
        if (situacaoLoja === 'cancelado') {
            await marcar(registro.ID, { SITUACAO: 'C', PENDENCIA: null, PROXIMA_TENTATIVA: null, MENSAGEM: 'Cancelado na loja antes de entrar no MaestriaTech', UPDATED_AT_MAGENTO: alteradoEm });
            return { resultado: 'cancelado', pedido_id: null };
        }
        const m = await montar(conf, pedido, ctx);
        return await gravarNovo(conf, pedido, registro, m, ctx);
    } catch (erro) {
        if (!(erro instanceof Pendencia)) console.error(`[magento2] pedido ${pedido.increment_id}:`, erro && erro.message);
        registro = (await registroDo(conf.empresaId, pedido.entity_id)) || registro;
        if (Number(registro.PEDIDO_ID)) return marcarAviso(registro, pedido, erro instanceof Pendencia ? erro.message : `Erro: ${erro.message}`);
        return registrarErro(registro, pedido, erro);
    }
}

// ------------------------------------------------------------------------------------------------- importação

/** Lojas (store views) do site da empresa; null = todas (site não configurado). */
async function lojasDoSite(conf, http) {
    if (!conf.websiteId) return null;
    const views = await http.chamar('GET', 'store/storeViews');
    const ids = (Array.isArray(views) ? views : []).filter((v) => Number(v.website_id) === Number(conf.websiteId)).map((v) => Number(v.id));
    if (!ids.length) throw new Pendencia(`O site (website) ${conf.websiteId} configurado não tem lojas na Magento`);
    return ids;
}

async function gravarUltimaLeitura(conf, data) {
    await executar(`UPDATE ${B('principal')}.integracao_magento2 SET ULTIMA_LEITURA_PEDIDOS = :data
        WHERE EMPRESA_ID = :empresa AND (ULTIMA_LEITURA_PEDIDOS IS NULL OR ULTIMA_LEITURA_PEDIDOS < :data)`, { data, empresa: conf.empresaId });
}

function novoResumo() {
    return { lidos: 0, importados: 0, aprovados: 0, cancelados: 0, com_pendencia: 0, com_erro: 0, sem_mudanca: 0, ignorados: 0, mensagens: [] };
}
function contar(resumo, r, pedido) {
    resumo.lidos += 1;
    const chave = { importado: 'importados', aprovado: 'aprovados', cancelado: 'cancelados', pendencia: 'com_pendencia', erro: 'com_erro', sem_mudanca: 'sem_mudanca', ignorado: 'ignorados' }[r.resultado];
    if (chave) resumo[chave] += 1;
    if (r.resultado === 'importado' && r.pendencia) resumo.com_pendencia += 1;
    if ((r.resultado === 'erro' || r.resultado === 'pendencia') && resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${pedido.increment_id}: ${r.pendencia}`);
}

/**
 * Importa os pedidos da empresa (rotina a cada 5 minutos ou "Sincronizar pedidos"). opcoes: { req, http (testes) }.
 * Erro de configuração ou de trava: ErroImportacao (a tela mostra a mensagem).
 */
class ErroImportacao extends Error {
    constructor(mensagem, status = 409) { super(mensagem); this.status = status; }
}

async function importar(conf, { req = null, http = null, agora = null } = {}) {
    if (!conf || !conf.ativo) throw new ErroImportacao('A integração Magento 2 desta empresa está desligada.');
    if (conf.processadoPor !== 'WEB') throw new ErroImportacao('Os pedidos desta empresa são importados pelo MaestriaTech desktop. Para importar pelo MaestriaTech, escolha "MaestriaTech" em "Quem processa" na tela da integração.');
    const chave = `${prefixo()}:${conf.empresaId}`;
    if (emAndamento.has(chave)) throw new ErroImportacao('A importação de pedidos desta empresa já está em andamento. Aguarde alguns instantes.');
    emAndamento.add(chave);
    const resumo = novoResumo();
    try {
        const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'pedidos' });
        const ctx = { http: cliente, req, regras: null };
        const lojas = await lojasDoSite(conf, cliente);
        const inicio = agora || agoraUtc();
        const desde = conf.ultimaLeituraPedidos ? menosMinutos(conf.ultimaLeituraPedidos, FOLGA_MINUTOS) : menosMinutos(inicio, DIAS_INICIAIS * 1440);
        const filtros = [[{ campo: 'updated_at', valor: desde, condicao: 'gteq' }]];
        if (lojas) filtros.push([{ campo: 'store_id', valor: lojas, condicao: 'in' }]);
        await cliente.listarTodos('orders', { filtros, ordem: [{ campo: 'updated_at', direcao: 'ASC' }] }, {
            aoReceberPagina: async (lote) => {
                let maior = null;
                for (const pedido of lote) {
                    contar(resumo, await processarPedido(conf, pedido, ctx), pedido);
                    const d = conversao.dataLoja(pedido.updated_at);
                    if (d && (!maior || d > maior)) maior = d;
                }
                if (maior) await gravarUltimaLeitura(conf, maior);
            },
        });
        // Novas tentativas dos pedidos com erro (sem mudança na loja, não voltam na leitura incremental)
        const repetir = await consultar(`SELECT ENTITY_ID AS entity FROM ${B('principal')}.pedido_magento2
            WHERE EMPRESA_ID = :empresa AND SITUACAO = 'E' AND TENTATIVAS < :max AND PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW()
            ORDER BY PROXIMA_TENTATIVA LIMIT 50`, { empresa: conf.empresaId, max: MAX_TENTATIVAS });
        for (const { entity } of repetir) {
            try {
                const pedido = await cliente.chamar('GET', `orders/${Number(entity)}`);
                contar(resumo, await processarPedido(conf, pedido, { ...ctx, forcar: true }), pedido);
            } catch (erro) {
                resumo.mensagens.push(`Pedido ${entity}: ${erro.message}`);
            }
        }
        return resumo;
    } finally {
        emAndamento.delete(chave);
    }
}

/** Reprocessa pedidos já lidos (ids de pedido_magento2 da mesma empresa): lê de novo na loja e processa, zerando as tentativas. */
async function reprocessar(conf, registros, { req = null, http = null } = {}) {
    const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'reprocessar' });
    const ctx = { http: cliente, req, regras: null, forcar: true };
    const resultados = [];
    for (const reg of registros) {
        await marcar(reg.ID, { TENTATIVAS: 0, PROXIMA_TENTATIVA: null, USUARIO_ID: Number(req && req.userId) || null });
        try {
            const pedido = await cliente.chamar('GET', `orders/${Number(reg.ENTITY_ID)}`);
            resultados.push({ id: reg.ID, increment_id: reg.INCREMENT_ID, ...(await processarPedido(conf, pedido, ctx)) });
        } catch (erro) {
            resultados.push({ id: reg.ID, increment_id: reg.INCREMENT_ID, resultado: 'erro', pendencia: erro.message });
        }
    }
    return resultados;
}

/** Rotina agendada: todas as empresas da web (configuracao.empresasDaWeb), uma de cada vez. */
async function rotina(empresas) {
    for (const conf of empresas) {
        try {
            const r = await importar(conf);
            if (r.lidos) console.log(`[magento2] empresa ${conf.empresaId}: ${r.lidos} pedido(s) lido(s), ${r.importados} importado(s), ${r.com_erro} com erro`);
        } catch (erro) {
            if (!(erro instanceof ErroImportacao)) console.error(`[magento2] pedidos da empresa ${conf.empresaId}:`, erro.message);
        }
    }
}

module.exports = {
    importar, reprocessar, processarPedido, montar, resolverCliente, produtosDosSkus, vendedorDoPedido, setorDoPedido, transportadoraDoPedido,
    ajustarParcelas, rotina, Pendencia, ErroImportacao, SITUACOES, MAX_TENTATIVAS, ESPERAS_MINUTOS, FOLGA_MINUTOS, DIAS_INICIAIS, textoPendencia,
};
