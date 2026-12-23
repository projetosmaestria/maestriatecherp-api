const { QueryTypes } = require('sequelize');
const conversao = require('./conversao');
const pagamento = require('./pagamento');

/*
 * API Distribuidor — importação dos pedidos (docs/integracao_distribuidor/). Regras do desktop (uIntegracaoDistribuidor.pas,
 * uDistribuidor.pas) com os defeitos corrigidos (levantamento) e as decisões de 23/12/2026.
 *
 * Leitura: POST /api/getPedidos devolve os pedidos de UMA data. A cada rodada são lidos hoje e os DIAS_RELIDOS dias
 * anteriores (ou desde a última leitura, até MAX_DIAS), sem repetir pelo id. A API não lê um pedido pelo id: o conteúdo
 * lido fica em pedido_distribuidor.DADOS, e "Reprocessar" e "Atualizar com os dados do distribuidor" usam esse conteúdo.
 *
 * Controle: uma linha de principal.pedido_distribuidor por empresa + id, ligada ao cad_orca por PEDIDO_ID. Pedido que o
 * DESKTOP já importou (APIDISTRIBUIDOR = 'S' e APIDISTRIBUIDOR_ID = id, na empresa ou na filial 0, do mesmo CPF/CNPJ) é
 * adotado: a linha aponta para ele e nada é gravado de novo. Erro em um pedido não trava os demais (novas tentativas em 5,
 * 15, 60 e 240 minutos, até 5).
 *   SITUACAO  P aguardando · I importado · E com erro (não gravado) · G descartado pelo usuário
 *
 * Depois de importado o pedido NUNCA é regravado sozinho (decisão 5; o desktop regravava o orçamento a cada leitura).
 * ASSINATURA é o conteúdo que está no SAX e ASSINATURA_LIDA o último lido: diferentes = "alterado no distribuidor", e a tela
 * oferece "Atualizar com os dados do distribuidor", só para orçamento em aberto. Cancelado no distribuidor só gera aviso.
 *
 * Gravação: as peças da gravação única do pedido (controllers/vendas/pedido_venda_gravacao.js `interno`) numa transação.
 */

const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const DIAS_RELIDOS = 3;
const MAX_DIAS = 30;
const SITUACOES = { P: 'Aguardando', I: 'Importado', E: 'Com erro', G: 'Descartado' };
const OBS_INTEGRACAO = 'Cadastro feito por integração API-Distribuidor';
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
const br = (v) => r2(v).toFixed(2).replace('.', ',');
const emAndamento = new Set();

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const prefixo = () => require('../../../utils/banco_empresa').prefixo();
const gravacao = () => require('../../../controllers/vendas/pedido_venda_gravacao').interno;
const vendas = () => require('../../../controllers/vendas/pedido_venda').interno;
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB API DISTRIBUIDOR' };

function horaLocal(somaMin = 0) {
    const d = new Date(Date.now() + somaMin * 60000);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ------------------------------------------------------------------------------------------------- pedido_distribuidor

const CAMPOS_REGISTRO = `ID, EMPRESA_ID, NUMERO, PEDIDO_ID, SITUACAO, STATUS_DISTRIBUIDOR, CANCELADO, ASSINATURA, ASSINATURA_LIDA, PENDENCIA, TENTATIVAS, VERSAO_PEDIDO,
    IF(PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW(), 'S', 'N') AS PODE_TENTAR`;

async function registroDo(empresaId, numero, transaction = null, travar = false) {
    const [l] = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM ${B('principal')}.pedido_distribuidor
          WHERE EMPRESA_ID = :empresa AND NUMERO = :numero ${travar ? 'FOR UPDATE' : ''}`,
    { empresa: Number(empresaId), numero: String(numero) }, transaction);
    return l || null;
}

/** Registros já lidos de uma lista de ids (para pular sem gravar os que não mudaram): Map(id → registro). */
async function registrosDe(empresaId, numeros) {
    const mapa = new Map();
    for (let k = 0; k < numeros.length; k += 500) {
        const linhas = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM ${B('principal')}.pedido_distribuidor WHERE EMPRESA_ID = :empresa AND NUMERO IN (:lote)`,
            { empresa: Number(empresaId), lote: numeros.slice(k, k + 500) });
        linhas.forEach((l) => mapa.set(String(l.NUMERO), l));
    }
    return mapa;
}

/** Grava (ou atualiza) a linha com o conteúdo lido. ASSINATURA (o que está no SAX) só muda na importação e na atualização. */
async function registrarLeitura(conf, pedido) {
    const r = conversao.resumo(pedido, conf);
    const repl = {
        empresa: conf.empresaId, numero: r.id, status: r.status || null, cancelado: r.cancelado ? 'S' : 'N', forma: r.forma_pagamento, email: r.vendedor_email || null,
        integrador: r.integrador ? r.integrador.nome : null, integradorDoc: r.integrador ? r.integrador.documento.slice(0, 20) : null, data: r.data,
        nome: r.cliente.nome || null, doc: r.cliente.documento || null, total: r.totais.total, dados: JSON.stringify(pedido), assinatura: conversao.assinatura(pedido),
    };
    const colunas = { STATUS_DISTRIBUIDOR: 'status', CANCELADO: 'cancelado', FORMA_PAGAMENTO: 'forma', VENDEDOR_EMAIL: 'email', INTEGRADOR_NOME: 'integrador', INTEGRADOR_DOCUMENTO: 'integradorDoc',
        DATA_PEDIDO_DISTRIBUIDOR: 'data', CLIENTE_NOME: 'nome', CLIENTE_DOCUMENTO: 'doc', VALOR_TOTAL: 'total', DADOS: 'dados', ASSINATURA_LIDA: 'assinatura' };
    const nomes = Object.keys(colunas);
    await executar(`INSERT INTO ${B('principal')}.pedido_distribuidor (EMPRESA_ID, NUMERO, ${nomes.join(', ')}, SITUACAO, TENTATIVAS, DATA_CADASTRO)
        VALUES (:empresa, :numero, ${nomes.map((c) => `:${colunas[c]}`).join(', ')}, 'P', 0, NOW())
        ON DUPLICATE KEY UPDATE ${nomes.map((c) => `${c} = VALUES(${c})`).join(', ')}, DATA_ATUALIZACAO = NOW()`, repl);
    return registroDo(conf.empresaId, r.id);
}

async function marcar(id, campos, transaction = null) {
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_distribuidor SET ${sets.join(', ')}, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { ...campos, id }, transaction);
}

const textoPendencia = (lista) => {
    const t = [...new Set(lista.filter(Boolean))].join(' · ');
    return t ? (t.length > 200 ? `${t.slice(0, 197)}...` : t) : null;
};

async function registrarErro(registro, erro) {
    const tentativas = Math.min(100, (Number(registro.TENTATIVAS) || 0) + 1);
    const espera = ESPERAS_MINUTOS[tentativas - 1];
    const lista = erro instanceof Pendencia ? erro.lista : [`Erro ao importar: ${erro && erro.message ? erro.message : erro}`];
    await marcar(registro.ID, {
        SITUACAO: 'E', PENDENCIA: textoPendencia(lista), MENSAGEM: lista.join('\n').slice(0, 5000), TENTATIVAS: tentativas,
        PROXIMA_TENTATIVA: tentativas < MAX_TENTATIVAS && espera ? horaLocal(espera) : null,
    });
    return { resultado: 'erro', pendencia: textoPendencia(lista) };
}

// ------------------------------------------------------------------------------------------------- cadastros do pedido

const COLUNA_SKU = { CODIGO: 'CODIGO', IDENTIFICACAO_1: 'NUM_ORIGINAL', IDENTIFICACAO_2: 'OUTRO_COD' };
const ROTULO_SKU = { CODIGO: 'código', IDENTIFICACAO_1: 'identificação 1', IDENTIFICACAO_2: 'identificação 2' };

/** Itens → produtos do SAX pelo código escolhido em "Código do produto" (SKU_PRODUTO). { linhas, problemas }. */
async function produtosDosItens(conf, itens) {
    const coluna = COLUNA_SKU[conf.sku] || 'CODIGO';
    const codigos = [...new Set(itens.map((i) => i.codigo).filter((c) => c && (coluna !== 'CODIGO' || /^\d{1,9}$/.test(c))))];
    const achados = codigos.length ? await consultar(`SELECT CODIGO AS produto, TRIM(${coluna}) AS codigo, IFNULL(ATIVO, 'S') AS ativo FROM ${B('publico')}.cad_prod
         WHERE ${coluna === 'CODIGO' ? 'CODIGO' : `TRIM(${coluna})`} IN (:codigos)`, { codigos: coluna === 'CODIGO' ? codigos.map(Number) : codigos }) : [];
    const mesmo = (a, b) => (coluna === 'CODIGO' ? Number(a) === Number(b) : texto(a).toUpperCase() === texto(b).toUpperCase());
    const linhas = [];
    const problemas = [];
    for (const it of itens) {
        const onde = `item ${it.codigo || 'sem código'}${it.grupo ? ` (${it.grupo})` : ''}`;
        if (!it.codigo) { problemas.push(`Pedido com ${onde}`); continue; }
        if (!(it.quantidade > 0)) { problemas.push(`Pedido com ${onde} sem quantidade`); continue; }
        let p = achados.filter((l) => mesmo(l.codigo, it.codigo));
        if (p.length > 1) { const ativos = p.filter((l) => l.ativo !== 'N'); if (ativos.length) p = ativos; }
        if (p.length > 1) problemas.push(`Mais de um produto com a ${ROTULO_SKU[conf.sku]} ${it.codigo} (${p.map((l) => l.produto).slice(0, 5).join(', ')})`);
        else if (p.length === 1) linhas.push({ produto: Number(p[0].produto), quantidade: it.quantidade, unitario: it.unitario });
        else problemas.push(`Produto não encontrado: ${onde}. Confira o ${ROTULO_SKU[conf.sku]} no cadastro de produtos`);
    }
    return { linhas, problemas };
}

const CNPJ_SQL = "UPPER(REPLACE(REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '-', ''), '/', ''), ' ', ''))";

/** Fornecedor pelo CNPJ (sem diferenciar a formatação; o ativo primeiro), ou 0. */
async function fornecedorPorCnpj(cnpj) {
    if (!cnpj) return 0;
    const [f] = await consultar(`SELECT CODIGO AS codigo FROM ${B('publico')}.cad_forn WHERE ${CNPJ_SQL} = :cnpj ORDER BY (IFNULL(ATIVO, 'S') <> 'N') DESC, CODIGO LIMIT 1`, { cnpj });
    return f ? Number(f.codigo) : 0;
}

/** Projeto do integrador: fornecedor pelo CNPJ (cadastrado se não existir) e o projeto dele (idem). Devolve ID_PROJETO. */
async function projetoDoIntegrador(i, req) {
    const auditoria = require('../../../utils/auditoria');
    const latin1 = vendas().paraLatin1;
    const doc = require('../../../utils/documentos').formatar(i.documento);
    let fornecedor = await fornecedorPorCnpj(i.documento);
    if (!fornecedor) {
        const [id] = await db().query(`INSERT INTO ${B('publico')}.cad_forn (RAZAO_SOCIAL, NOME_FANTASIA, FIS_JUR, CNPJ, INSCRICAO, ATIVO, DATA_CADASTRO, OBSERVACOES)
            VALUES (:nome, :fantasia, :fj, :doc, '', 'S', CURDATE(), :obs)`,
        { replacements: { nome: i.nome, fantasia: i.fantasia, fj: i.documento.length === 14 ? 'J' : 'F', doc, obs: latin1(OBS_INTEGRACAO) }, type: QueryTypes.INSERT });
        fornecedor = Number(id);
        await auditoria.registrar(reqSistema(req), {
            tabela: 'cad_forn', entidade: 'Fornecedor', registroId: fornecedor, acao: 'I', antes: null, depois: { razao_social: i.nome, nome_fantasia: i.fantasia, cnpj: doc },
            rotulos: { razao_social: 'Razão social', nome_fantasia: 'Nome fantasia', cnpj: 'CNPJ/CPF' }, descricao: `${i.fantasia}: integrador cadastrado pelo pedido da API Distribuidor`,
        });
    }
    const [p] = await consultar(`SELECT ID_PROJETO AS id FROM ${B('publico')}.projeto WHERE FORNECEDOR_ID = :f ORDER BY (IFNULL(ATIVO, 'S') = 'S') DESC, ID_PROJETO LIMIT 1`, { f: fornecedor });
    if (p) return Number(p.id);
    const [id] = await db().query(`INSERT INTO ${B('publico')}.projeto (DESCRICAO, FORNECEDOR_ID, OBS_GERAL, OBS_DESCRICAO, ATIVO, DATA_CADASTRO)
        VALUES (:descricao, :f, :obs, :obs, 'S', CURDATE())`, { replacements: { descricao: i.fantasia, f: fornecedor, obs: latin1(OBS_INTEGRACAO) }, type: QueryTypes.INSERT });
    await auditoria.registrar(reqSistema(req), {
        tabela: 'projeto', entidade: 'Projeto', registroId: Number(id), acao: 'I', antes: null, depois: { descricao: i.fantasia, fornecedor },
        rotulos: { descricao: 'Descrição', fornecedor: 'Fornecedor' }, descricao: `${i.fantasia}: projeto do integrador cadastrado pelo pedido da API Distribuidor`,
    });
    return Number(id);
}

/** Vendedor ativo com o e-mail do pedido; nenhum ou mais de um → o vendedor padrão, com aviso (decisão 9). */
async function vendedorDoPedido(conf, email) {
    const padrao = Number(conf.vendedorPadrao) || 0;
    if (!email) return { codigo: padrao, aviso: 'Pedido sem o e-mail do vendedor: entrou com o vendedor padrão' };
    const achados = await consultar(`SELECT CODIGO AS codigo FROM ${B('publico')}.cad_vend WHERE LOWER(TRIM(EMAIL)) = :email AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 2`, { email });
    if (achados.length === 1) return { codigo: Number(achados[0].codigo) };
    return { codigo: padrao, aviso: `${achados.length ? 'Mais de um colaborador ativo' : 'Nenhum colaborador ativo'} com o e-mail do vendedor (${email}): entrou com o vendedor padrão` };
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
 * Cliente pelo CPF/CNPJ (sem diferenciar a formatação). Existente: só preenche o que estiver vazio (o endereço só se o do
 * cadastro estiver vazio, e então todo junto); o endereço de entrega fica no pedido. O desktop sobrescrevia (decisão 12).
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
                descricao: `${atual.apelido || atual.nome}: dados vazios preenchidos pelo pedido da API Distribuidor`,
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
        consumidor_final: dados.tipo === 'F' ? 'S' : (regras.consumidor_final_padrao ? 'S' : 'N'), indicador_presenca: 0,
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
        descricao: `${dados.apelido || dados.nome}: cadastrado pelo pedido da API Distribuidor`,
    });
    return { codigo, criado: true };
}

// ------------------------------------------------------------------------------------------------- montagem e gravação

/** Tudo o que o pedido precisa antes de gravar (não grava nada). O que impede → Pendencia; o resto → avisos. */
async function montar(conf, pedido, ctx) {
    const problemas = [];
    const avisos = [];
    const d = conversao.dados(pedido);
    const situacao = conf.situacaoPedido === 'PEDIDO' ? 'AI' : 'EA';
    const doc = conversao.documentoDoPedido(pedido);
    if (!doc.documento) problemas.push(doc.invalido ? `CPF/CNPJ inválido no pedido (${doc.invalido})` : 'Pedido sem CPF/CNPJ do cliente');
    const itens = conversao.itens(pedido);
    if (!itens.length) problemas.push('Pedido sem produtos');
    const { linhas, problemas: pItens } = await produtosDosItens(conf, itens);
    problemas.push(...pItens);
    if (!conf.vendedorPadrao) problemas.push('Sem vendedor padrão: configure na integração');
    const vendedor = await vendedorDoPedido(conf, conversao.emailVendedor(pedido));
    if (vendedor.aviso) avisos.push(vendedor.aviso);
    if (!conf.setorPedido) problemas.push('Sem setor de estoque: configure o setor dos pedidos na integração');
    const transacao = await require('../../fiscal/tributacao/transacao_venda').codigoDoParametro(conf.empresaId);
    if (situacao === 'AI' && !transacao) problemas.push('Pedido sem transação de venda: preencha a transação padrão em Empresas > Parâmetros da empresa > Vendas');
    if (!ctx.regras) ctx.regras = await pagamento.regrasDaEmpresa(conf);
    const pg = pagamento.resolver(conversao.formaPagamento(pedido), ctx.regras);
    avisos.push(...pg.avisos);
    if (!pg.tipo) problemas.push('Sem tipo de recebimento: configure o tipo de recebimento padrão na integração');
    const entrega = conversao.entrega(pedido);
    if (!entrega.endereco || !entrega.cep) avisos.push('Endereço de entrega incompleto: confira no pedido');
    const integrador = conversao.integrador(pedido);
    if (!integrador) avisos.push('Pedido sem o CNPJ do integrador: entrou sem projeto');
    else if (!integrador.valido || !integrador.nome) avisos.push('Integrador com CNPJ inválido ou sem nome: o pedido entrou sem projeto');
    const totais = conversao.totais(pedido);
    if (totais.comissao > 0 && !conf.produtoComissao) avisos.push(`Comissão do integrador de ${br(totais.comissao)} não lançada: escolha o produto da comissão na integração`);
    if (problemas.length) throw new Pendencia(problemas);

    const item = (l, i) => ({ sequencia: i + 1, produto: l.produto, quantidade: l.quantidade, unitario: l.unitario, desconto: 0, bruto: r2(l.quantidade * l.unitario), impostos: {} });
    const produtos = linhas.map(item);
    // Desconto rateado nos itens, com a sobra no último (como o desktop); a comissão do integrador não entra no rateio
    gravacao().ratearDesconto(produtos, totais.desconto);
    if (totais.comissao > 0 && conf.produtoComissao) produtos.push(item({ produto: conf.produtoComissao, quantidade: 1, unitario: totais.comissao }, produtos.length));
    const bloqueados = await require('../../precos').bloqueio.conferir(produtos.map((p) => p.produto));
    if (bloqueados.length) throw new Pendencia(bloqueados);

    const pesos = await consultar(`SELECT CODIGO AS c, IFNULL(PESO, 0) AS peso FROM ${B('publico')}.cad_prod WHERE CODIGO IN (:ids)`, { ids: produtos.map((p) => p.produto) });
    const peso = new Map(pesos.map((p) => [Number(p.c), Number(p.peso) || 0]));
    const documentos = require('../../../utils/documentos');
    const v = vendas();
    const id = conversao.idPedido(pedido);
    const cab = {
        FILIAL: conf.empresaId, VENDEDOR: vendedor.codigo, SETOR: conf.setorPedido, FORMA_PAGAMENTO: pg.forma, FRETE: conversao.frete(pedido), VALOR_FRETE: totais.frete,
        TRANSPORTADORA: await fornecedorPorCnpj(documentos.limpar(conversao.texto(d.cnpj_transportadora))), ID_INTERNA: id, COD_EXTERNO: Number(id), APIDISTRIBUIDOR: 'S', APIDISTRIBUIDOR_ID: Number(id),
        DATA_ATUALIZACAO_INTEGRACAO: conversao.dataTexto(d.data_atualizacao) || conversao.dataPedido(pedido), PESO_BRUTO: r2(produtos.reduce((s, p) => s + p.quantidade * (peso.get(p.produto) || 0), 0)),
        OBSERVACOES: v.paraLatin1(conversao.texto(d.observacoes)).slice(0, 60000),
        ENDERECO_CLI: entrega.endereco, NUMERO_CLI: entrega.numero, COMPLEMENTO_CLI: entrega.complemento, BAIRRO_CLI: entrega.bairro, CIDADE_CLI: entrega.cidade,
        ESTADO_CLI: entrega.estado, CEP_CLI: entrega.cep, CODIGO_IBGE_CLI: await codigoIbge(entrega.cidade, entrega.estado, entrega.ibge),
    };
    for (const k of ['ENDERECO_CLI', 'NUMERO_CLI', 'COMPLEMENTO_CLI', 'BAIRRO_CLI', 'CIDADE_CLI']) if (cab[k]) cab[k] = v.paraLatin1(cab[k]);
    return {
        situacao, cab, produtos, avisos, transacao, pagamento: pg, totais, dadosCli: conversao.dadosCliente(pedido, doc.documento),
        integrador: integrador && integrador.valido && integrador.nome ? integrador : null, data: conversao.dataPedido(pedido) || horaLocal(),
    };
}

/** Cliente e projeto do pedido (cadastrados quando não existem) no cabeçalho. */
async function completarCadastros(m, ctx) {
    const cliente = await resolverCliente(m.dadosCli, ctx.req);
    m.cab.CLIENTE = cliente.codigo;
    m.cab.ID_PROJETO = m.integrador ? await projetoDoIntegrador(m.integrador, ctx.req) : 0;
    return cliente;
}

/** Impostos, totais e parcelas do pedido montado; o total diferente do distribuidor vira aviso (decisão 11). */
async function calcular(m, ctx, avisos, t) {
    const g = gravacao();
    // Presença do desktop: índice 0 (não se aplica)
    const imp = await g.calcularImpostos(null, { efetivo: m.cab, produtos: m.produtos, servicos: [], transaction: t, fiscal: { transacao: m.transacao, presenca: { nfe: 0, indice: 0 }, consumidor: null } });
    const totais = { ...g.totais(m.produtos, []), TOTAL_GERAL: r2(imp.totalGeral) };
    if (Math.abs(r2(totais.TOTAL_GERAL - m.totais.total)) > 0.05) avisos.push(`Total no MaestriaTech (${br(totais.TOTAL_GERAL)}) diferente do total do distribuidor (${br(m.totais.total)}): confira itens, frete, desconto e impostos`);
    const parcelas = pagamento.parcelas({ total: totais.TOTAL_GERAL, forma: m.pagamento.forma, tipo: m.pagamento.tipo, base: m.data.slice(0, 10), frete: m.cab.VALOR_FRETE }, ctx.regras);
    return { imp, totais, parcelas };
}

async function versaoDo(codigo) {
    const v = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    return v && v.versao ? String(v.versao).slice(0, 40) : null;
}

async function gravarNovo(conf, pedido, registro, m, ctx) {
    const g = gravacao();
    const v = vendas();
    const numero = conversao.idPedido(pedido);
    const cliente = await completarCadastros(m, ctx);
    const quando = v.agora();
    await require('../../../controllers/vendas/pedido_venda_parametros').preencherPadroes({}, { cab: m.cab, parcelas: [], os: false, dataCadastro: quando.data, paraLatin1: v.paraLatin1 });
    const erros = [];
    await g.validarCodigos(m.cab, m.produtos, [], [{ tipo_receb: m.pagamento.tipo }], erros, true);
    if (erros.length) throw new Pendencia(erros);
    const avisos = [...m.avisos];

    const codigo = await db().transaction(async (t) => {
        const atual = await registroDo(conf.empresaId, numero, t, true);
        if (atual && Number(atual.PEDIDO_ID)) return -Number(atual.PEDIDO_ID);
        const { imp, totais, parcelas } = await calcular(m, ctx, avisos, t);
        const aprovado = m.situacao === 'AI';
        const id = await g.inserir('cad_orca', {
            TIPO: '1', SITUACAO: m.situacao, DATA_CADASTRO: m.data.slice(0, 10), HORA_CADASTRO: m.data.slice(11, 19),
            ...(aprovado ? { DATA_PEDIDO: quando.data, HORA_PEDIDO: quando.hora, DATA_APROV: quando.data, HORA_APROV: quando.hora } : {}),
            LIG_ID_USUARIO: Number(ctx.req && ctx.req.userId) || 0, TABELA: 'P', STATUS: 0, QTDE_PARCELAS: parcelas.length, OBSERVACOES2: '', PERC_PROD_MANIP: 100,
            ...m.cab, ...totais, ...imp.cabecalho, TRANSACAO: m.transacao || 0, INDICADOR_PRESENCA: 0,
        }, t);
        const errosT = [];
        await g.gravarProdutos(id, m.produtos, m.cab.TABELA_PRECO_ID, t, errosT);
        await g.gravarParcelas(id, parcelas, t, errosT);
        if (errosT.length) throw new Pendencia(errosT);
        await g.gravarImpostosItens(id, imp, t);
        await marcar(registro.ID, {
            PEDIDO_ID: id, SITUACAO: 'I', PENDENCIA: textoPendencia(avisos), MENSAGEM: avisos.join('\n') || null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null, ASSINATURA: conversao.assinatura(pedido),
        }, t);
        return id;
    });
    if (codigo < 0) return { resultado: 'sem_mudanca', pedido_id: -codigo };
    await marcar(registro.ID, { VERSAO_PEDIDO: await versaoDo(codigo) });
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: m.situacao === 'AI' ? 'Pedido de venda' : 'Orçamento de venda', registroId: codigo, acao: 'I', depois: await g.resumoParaLog(codigo).catch(() => null),
        descricao: `nº ${codigo} incluído pela integração API Distribuidor (pedido ${numero} do distribuidor)${cliente.criado ? '; cliente cadastrado' : ''}`,
    });
    return { resultado: 'importado', pedido_id: codigo, situacao: m.situacao, cliente_criado: cliente.criado, pendencia: textoPendencia(avisos) };
}

/** Pedido que o desktop já tinha importado (antes de a empresa passar para a web): só liga a linha a ele. */
async function adotarDoDesktop(conf, pedido, registro) {
    const doc = conversao.documentoDoPedido(pedido).documento;
    const [o] = await consultar(`SELECT o.CODIGO AS codigo FROM ${B('principal')}.cad_orca o LEFT JOIN ${B('publico')}.cad_clie c ON c.CODIGO = o.CLIENTE
        WHERE o.ID_INTERNA = :numero AND o.APIDISTRIBUIDOR = 'S' AND o.APIDISTRIBUIDOR_ID = :id AND (o.FILIAL = :empresa OR IFNULL(o.FILIAL, 0) = 0)
          ${doc ? "AND UPPER(REPLACE(REPLACE(REPLACE(REPLACE(IFNULL(c.CPF, ''), '.', ''), '-', ''), '/', ''), ' ', '')) = :doc" : ''}
        ORDER BY (o.FILIAL = :empresa) DESC, o.CODIGO DESC LIMIT 1`, { empresa: conf.empresaId, numero: conversao.idPedido(pedido), id: Number(conversao.idPedido(pedido)), doc });
    if (!o) return null;
    const campos = {
        PEDIDO_ID: Number(o.codigo), SITUACAO: 'I', PENDENCIA: null, MENSAGEM: 'Pedido já importado pelo MaestriaTech desktop', TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
        ASSINATURA: conversao.assinatura(pedido), VERSAO_PEDIDO: await versaoDo(Number(o.codigo)),
    };
    await marcar(registro.ID, campos);
    return { ...registro, ...campos };
}

async function marcarAviso(registro, aviso) {
    await marcar(registro.ID, { PENDENCIA: textoPendencia([aviso]), MENSAGEM: aviso });
    return { resultado: 'pendencia', pedido_id: Number(registro.PEDIDO_ID), pendencia: aviso };
}

/** Cancelado no distribuidor: só avisa (o pedido do SAX não muda). */
async function avisarCancelado(registro) {
    const [o] = await consultar(`SELECT SITUACAO AS s FROM ${B('principal')}.cad_orca WHERE CODIGO = :c`, { c: Number(registro.PEDIDO_ID) });
    if (!o || o.s === 'CA') return { resultado: 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) };
    return marcarAviso(registro, `Cancelado no distribuidor: o ${o.s === 'EA' ? 'orçamento' : 'pedido'} ${registro.PEDIDO_ID} continua no MaestriaTech (cancele-o em Vendas, se for o caso)`);
}

const mesmoConteudo = (registro, pedido, conf) => registro.ASSINATURA_LIDA === conversao.assinatura(pedido) && texto(registro.STATUS_DISTRIBUIDOR) === conversao.status(pedido)
    && (registro.CANCELADO === 'S') === conversao.cancelado(pedido, conf);

/** O pedido já foi tratado com este conteúdo e não precisa de nada? (registro = linha lida antes de gravar) */
function semMudanca(registro, pedido, conf, forcar) {
    if (!registro || forcar || !mesmoConteudo(registro, pedido, conf)) return false;
    if (registro.SITUACAO === 'P') return registro.CANCELADO === 'S';
    if (registro.SITUACAO === 'E') return registro.PODE_TENTAR !== 'S' || Number(registro.TENTATIVAS) >= MAX_TENTATIVAS;
    return true;
}

/**
 * Um pedido lido. ctx: { req, forcar, regras, anterior (linha já lida; undefined = ler) }.
 * Devolve { resultado: importado | alterado | pendencia | erro | sem_mudanca | ignorado, ... }.
 */
async function processarPedido(conf, pedido, ctx = {}) {
    const numero = conversao.idPedido(pedido);
    if (!numero) return { resultado: 'ignorado' };
    const anterior = ctx.anterior !== undefined ? ctx.anterior : await registroDo(conf.empresaId, numero);
    if (semMudanca(anterior, pedido, conf, ctx.forcar)) return { resultado: anterior.SITUACAO === 'G' || !Number(anterior.PEDIDO_ID) ? 'ignorado' : 'sem_mudanca', pedido_id: Number(anterior.PEDIDO_ID) || null };
    let registro = await registrarLeitura(conf, pedido);
    if (registro.SITUACAO === 'G' && !ctx.forcar) return { resultado: 'ignorado' };
    const cancelado = conversao.cancelado(pedido, conf);
    try {
        if (!Number(registro.PEDIDO_ID)) registro = (await adotarDoDesktop(conf, pedido, registro)) || registro;
        if (Number(registro.PEDIDO_ID)) {
            if (cancelado && !(anterior && anterior.CANCELADO === 'S' && Number(anterior.PEDIDO_ID))) return await avisarCancelado(registro);
            return { resultado: registro.ASSINATURA !== registro.ASSINATURA_LIDA ? 'alterado' : 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) };
        }
        if (cancelado) {
            await marcar(registro.ID, { SITUACAO: 'P', PENDENCIA: null, PROXIMA_TENTATIVA: null, MENSAGEM: 'Cancelado no distribuidor: não entra no MaestriaTech' });
            return { resultado: 'ignorado' };
        }
        return await gravarNovo(conf, pedido, registro, await montar(conf, pedido, ctx), ctx);
    } catch (erro) {
        if (!(erro instanceof Pendencia)) console.error(`[distribuidor] pedido ${numero}:`, erro && erro.message);
        registro = (await registroDo(conf.empresaId, numero)) || registro;
        if (Number(registro.PEDIDO_ID)) return marcarAviso(registro, erro instanceof Pendencia ? erro.message : `Erro: ${erro.message}`);
        return registrarErro(registro, erro);
    }
}

/** Conteúdo do pedido gravado na linha, ou null. */
async function pedidoGravado(id) {
    const [l] = await consultar(`SELECT DADOS AS dados FROM ${B('principal')}.pedido_distribuidor WHERE ID = :id`, { id: Number(id) });
    try { return JSON.parse(l.dados); } catch (e) { return null; }
}

/**
 * "Atualizar com os dados do distribuidor": regrava o orçamento em aberto com o último conteúdo lido (cliente, vendedor,
 * itens, frete, desconto, forma, parcelas, projeto, observações e entrega). Ficam como estão no SAX: setor, tabela de preços,
 * tipo de pedido e o resto do cabeçalho. Pedido aprovado, com serviço ou com item separado não muda.
 */
async function atualizar(conf, registro, { req = null } = {}) {
    const codigo = Number(registro.PEDIDO_ID);
    if (!codigo) throw new ErroImportacao('Este pedido ainda não entrou no MaestriaTech: use "Reprocessar".');
    const pedido = await pedidoGravado(registro.ID);
    if (!pedido) throw new ErroImportacao('O conteúdo do pedido do distribuidor não foi encontrado.');
    const g = gravacao();
    const v = vendas();
    const conferir = async (t) => {
        const [o] = await consultar(`SELECT SITUACAO AS s, SETOR AS setor, TABELA_PRECO_ID AS tabela, TRANSACAO AS transacao, (SELECT COUNT(*) FROM ${B('principal')}.ser_orca WHERE ORCAMENTO = :c) AS servicos
              FROM ${B('principal')}.cad_orca WHERE CODIGO = :c ${t ? 'FOR UPDATE' : ''}`, { c: codigo }, t);
        if (!o) throw new ErroImportacao(`O orçamento ${codigo} não existe mais no MaestriaTech.`);
        if (o.s !== 'EA') throw new ErroImportacao(`Só o orçamento em aberto pode ser atualizado. O ${codigo} está como "${v.SITUACOES[o.s] || o.s}": estorne o pedido antes ou altere-o em Vendas.`);
        if (Number(o.servicos)) throw new ErroImportacao(`O orçamento ${codigo} tem serviços lançados no MaestriaTech: altere-o em Vendas.`);
        return o;
    };
    const o = await conferir();
    const ctx = { req, regras: null };
    const avisos = [];
    try {
        const m = await montar(conf, pedido, ctx);
        avisos.push(...m.avisos);
        if (Number(o.setor)) m.cab.SETOR = Number(o.setor);
        if (Number(o.transacao)) m.transacao = Number(o.transacao);
        // Valores do SAX que somariam por cima do que o distribuidor informou
        Object.assign(m.cab, { VALOR_SEGURO: 0, OUTRAS_DESPESAS: 0, ADIC_FINANCEIRO: 0 });
        await completarCadastros(m, ctx);
        const erros = [];
        await g.validarCodigos(m.cab, m.produtos, [], [{ tipo_receb: m.pagamento.tipo }], erros, true);
        if (erros.length) throw new Pendencia(erros);
        const antes = await g.resumoParaLog(codigo).catch(() => null);
        await db().transaction(async (t) => {
            await conferir(t);
            const { imp, totais, parcelas } = await calcular(m, ctx, avisos, t);
            const { ID_INTERNA, COD_EXTERNO, APIDISTRIBUIDOR, APIDISTRIBUIDOR_ID, FILIAL, ...cab } = m.cab;
            await g.atualizar('cad_orca', { ...cab, ...totais, ...imp.cabecalho, TRANSACAO: m.transacao || 0, QTDE_PARCELAS: parcelas.length }, { CODIGO: codigo }, t);
            const errosT = [];
            await g.gravarProdutos(codigo, m.produtos, Number(o.tabela) || 0, t, errosT);
            if (!errosT.length) await g.gravarParcelas(codigo, parcelas, t, errosT);
            if (errosT.length) throw new Pendencia(errosT);
            await g.gravarImpostosItens(codigo, imp, t);
            await marcar(registro.ID, {
                SITUACAO: 'I', PENDENCIA: textoPendencia(avisos), MENSAGEM: avisos.join('\n') || null, ASSINATURA: conversao.assinatura(pedido), USUARIO_ID: Number(req && req.userId) || null,
            }, t);
        });
        await marcar(registro.ID, { VERSAO_PEDIDO: await versaoDo(codigo) });
        await require('../../../utils/auditoria').registrar(reqSistema(req), {
            ...v.LOG, entidade: 'Orçamento de venda', registroId: codigo, acao: 'A', antes, depois: await g.resumoParaLog(codigo).catch(() => null),
            descricao: `nº ${codigo} atualizado com os dados do distribuidor (pedido ${registro.NUMERO})`,
        });
    } catch (erro) {
        if (erro instanceof Pendencia) throw new ErroImportacao(`O orçamento ${codigo} não foi atualizado: ${erro.message}`);
        throw erro;
    }
    return { pedido_id: codigo, pendencia: textoPendencia(avisos) };
}

// ------------------------------------------------------------------------------------------------- importação

function novoResumo() {
    return { lidos: 0, importados: 0, alterados: 0, com_pendencia: 0, com_erro: 0, sem_mudanca: 0, ignorados: 0, mensagens: [] };
}
function contar(resumo, r, numero) {
    resumo.lidos += 1;
    const chave = { importado: 'importados', alterado: 'alterados', pendencia: 'com_pendencia', erro: 'com_erro', sem_mudanca: 'sem_mudanca', ignorado: 'ignorados' }[r.resultado];
    if (chave) resumo[chave] += 1;
    if (r.resultado === 'importado' && r.pendencia) resumo.com_pendencia += 1;
    if (['erro', 'pendencia'].includes(r.resultado) && resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${numero}: ${r.pendencia}`);
}

/** Datas a ler (AAAA-MM-DD), da mais antiga para hoje (puro). */
function datasDaLeitura(ultimaLeitura, hoje = horaLocal().slice(0, 10)) {
    const dia = (iso) => Date.parse(`${iso}T12:00:00Z`) / 86400000;
    const desde = /^\d{4}-\d{2}-\d{2}/.test(texto(ultimaLeitura)) ? dia(texto(ultimaLeitura).slice(0, 10)) : dia(hoje);
    const dias = Math.max(DIAS_RELIDOS, Math.min(MAX_DIAS, Math.round(dia(hoje) - desde)));
    return Array.from({ length: dias + 1 }, (_, i) => new Date((dia(hoje) - dias + i) * 86400000).toISOString().slice(0, 10));
}

/** Importa os pedidos (rotina ou "Sincronizar pedidos"). opcoes: { req, http (testes) }. */
async function importar(conf, { req = null, http = null } = {}) {
    if (!conf || !conf.ativo) throw new ErroImportacao('A integração API Distribuidor desta empresa está desligada.');
    if (conf.processadoPor !== 'WEB') throw new ErroImportacao('Os pedidos desta empresa são importados pelo MaestriaTech desktop. Para importar pelo MaestriaTech, escolha "MaestriaTech" em "Quem processa" na tela da integração.');
    const chave = `${prefixo()}:${conf.empresaId}`;
    if (emAndamento.has(chave)) throw new ErroImportacao('A importação de pedidos desta empresa já está em andamento. Aguarde alguns instantes.');
    emAndamento.add(chave);
    const resumo = novoResumo();
    try {
        const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'pedidos' });
        const inicio = horaLocal();
        const porId = new Map();
        let completa = true;
        for (const [i, data] of datasDaLeitura(conf.ultimaLeitura, inicio.slice(0, 10)).entries()) {
            try {
                for (const p of await cliente.pedidosDaData(data)) { const id = conversao.idPedido(p); if (id) porId.set(id, p); }
            } catch (erro) {
                if (i === 0) throw erro;
                // O que já foi lido é aproveitado; a última leitura não avança e as datas voltam na próxima rodada
                completa = false;
                resumo.mensagens.push(`Leitura interrompida em ${data.split('-').reverse().join('/')}: ${erro.message}`);
                break;
            }
        }
        const anteriores = await registrosDe(conf.empresaId, [...porId.keys()]);
        const ctx = { req, regras: null };
        for (const [id, pedido] of porId) contar(resumo, await processarPedido(conf, pedido, Object.assign(ctx, { anterior: anteriores.get(id) || null })), id);
        if (completa) await executar(`UPDATE ${B('principal')}.integracao_distribuidor SET ULTIMA_LEITURA = :inicio, ULTIMA_SINCRONIZACAO = DATE(:inicio) WHERE ID = :id`, { inicio, id: Number(conf.id) || 0 });
        return resumo;
    } finally {
        emAndamento.delete(chave);
    }
}

/** Reprocessa pedidos já lidos (com o conteúdo gravado), zerando as tentativas. */
async function reprocessar(conf, registros, { req = null } = {}) {
    const ctx = { req, regras: null, forcar: true };
    const resultados = [];
    for (const reg of registros) {
        await marcar(reg.ID, { TENTATIVAS: 0, PROXIMA_TENTATIVA: null, USUARIO_ID: Number(req && req.userId) || null });
        const pedido = await pedidoGravado(reg.ID);
        const r = pedido ? await processarPedido(conf, pedido, ctx) : { resultado: 'erro', pendencia: 'o conteúdo do pedido não foi encontrado' };
        resultados.push({ id: reg.ID, numero: reg.NUMERO, ...r });
    }
    return resultados;
}

async function rotina(empresas) {
    for (const conf of empresas) {
        try {
            const r = await importar(conf);
            if (r.importados || r.alterados || r.com_erro) console.log(`[distribuidor] empresa ${conf.empresaId}: ${r.lidos} pedido(s) lido(s), ${r.importados} importado(s), ${r.alterados} alterado(s) no distribuidor, ${r.com_erro} com erro`);
        } catch (erro) {
            if (!(erro instanceof ErroImportacao)) console.error(`[distribuidor] pedidos da empresa ${conf.empresaId}:`, erro.message);
        }
    }
}

module.exports = {
    importar, reprocessar, atualizar, processarPedido, montar, resolverCliente, produtosDosItens, vendedorDoPedido, projetoDoIntegrador, fornecedorPorCnpj, semMudanca, datasDaLeitura,
    pedidoGravado, marcar, rotina, Pendencia, ErroImportacao, SITUACOES, MAX_TENTATIVAS, ESPERAS_MINUTOS, textoPendencia,
};
