const { QueryTypes } = require('sequelize');
const conversao = require('./conversao');
const pagamento = require('./pagamento');

/*
 * Loja Integrada — importação dos pedidos da loja (docs/integracao_lojaintegrada/). Mesmo desenho do Magento 2
 * (services/integracao/magento2/pedidos.js), com as regras do desktop (uIntegracaoLojaIntegrada.pas) e os defeitos dele
 * corrigidos (levantamento, seção 6):
 *
 * Leitura: GET /v1/pedido/search/?since_atualizado=<última data_modificacao lida − FOLGA_MINUTOS> (sem leitura anterior:
 * os últimos DIAS_INICIAIS dias), paginada; depois GET /v1/pedido/{numero} de cada um. Uma varredura só (o desktop fazia
 * duas, orçamentos e pedidos). A data só avança depois de ler todas as páginas; pedido com erro NÃO trava o avanço (ele
 * fica em pedido_lojaintegrada com novas tentativas — o desktop relia tudo a cada rodada, defeito 10).
 *
 * Controle: cada pedido lido vira uma linha de principal.pedido_lojaintegrada (única por empresa + número), ligada ao
 * cad_orca por PEDIDO_ID. A duplicidade é por empresa + número (o desktop procurava ID_INTERNA em todos os canais e
 * empresas, defeito 8). Pedido que o DESKTOP já importou (cad_orca com LOJA_INTEGRADA = 'S', mesma FILIAL e ID_INTERNA =
 * número) é adotado: a linha passa a apontar para ele e nada é gravado de novo.
 *   SITUACAO  P aguardando · I importado · E com erro (não gravado; até MAX_TENTATIVAS com espera crescente) ·
 *             G descartado pelo usuário · C cancelado
 *
 * Situação (decisão 2): pago → AI (ou EA com "pagos entram como orçamento"); aguardando pagamento e pagamento em análise →
 * EA; orçamento importado que depois é pago → AI, se não foi faturado nem alterado no SAX; cancelado na loja → com
 * SINCRONIZAR_CANCELADOS, cancela no SAX o que não foi faturado nem separado; senão, pendência.
 *
 * Gravação: as peças da gravação única do pedido (controllers/vendas/pedido_venda_gravacao.js `interno`) numa transação:
 * cad_orca + pro_orca + par_orca, impostos, códigos conferidos, auditoria. Cliente cadastrado antes (decisão 4: o
 * existente só recebe os dados que estiverem vazios; o endereço de entrega vai só no pedido).
 */

const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const FOLGA_MINUTOS = 10;
const DIAS_INICIAIS = Number(process.env.LOJAINTEGRADA_PEDIDOS_DIAS_INICIAIS) || 3;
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
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB LOJA INTEGRADA' };

function horaLocal(somaMin = 0) {
    const d = new Date(Date.now() + somaMin * 60000);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function menosMinutos(data, min) {
    const d = new Date(`${data.replace(' ', 'T')}`);
    d.setMinutes(d.getMinutes() - min);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function somaDias(data, dias) {
    const d = new Date(`${String(data).slice(0, 10)}T12:00:00`);
    d.setDate(d.getDate() + dias);
    return d.toISOString().slice(0, 10);
}

// ------------------------------------------------------------------------------------------------- pedido_lojaintegrada

async function registroDo(empresaId, numero, transaction = null, travar = false) {
    const [l] = await consultar(`SELECT ID, EMPRESA_ID, NUMERO, PEDIDO_ID, SITUACAO, SITUACAO_LOJA, PENDENCIA, TENTATIVAS, VERSAO_PEDIDO,
            DATE_FORMAT(DATA_MODIFICACAO_LOJA, '%Y-%m-%d %H:%i:%s') AS DATA_MODIFICACAO_LOJA,
            IF(PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW(), 'S', 'N') AS PODE_TENTAR
          FROM ${B('principal')}.pedido_lojaintegrada WHERE EMPRESA_ID = :empresa AND NUMERO = :numero ${travar ? 'FOR UPDATE' : ''}`,
    { empresa: Number(empresaId), numero: Number(numero) }, transaction);
    return l || null;
}

async function registrarLeitura(conf, pedido) {
    const doc = conversao.documentoDoPedido(pedido).documento;
    const r = conversao.resumo(pedido, { documento: doc });
    const pg = pagamento.pagamentoPrincipal(pedido);
    const repl = {
        empresa: conf.empresaId, numero: Number(pedido.numero), situacao: pagamento.codigoSituacao(pedido).slice(0, 50) || null,
        forma: pagamento.codigoForma(pg).slice(0, 100) || null, envio: conversao.envio(pedido).id,
        modificado: conversao.dataLoja(pedido.data_modificacao), criado: conversao.dataLoja(pedido.data_criacao),
        nome: String(r.cliente.nome || '').slice(0, 100) || null, doc: r.cliente.documento || null, total: r2(pedido.valor_total), resumo: JSON.stringify(r),
    };
    await executar(`INSERT INTO ${B('principal')}.pedido_lojaintegrada (EMPRESA_ID, NUMERO, SITUACAO_LOJA, FORMA_PAGAMENTO, ENVIO_ID, DATA_MODIFICACAO_LOJA,
            DATA_PEDIDO_LOJA, CLIENTE_NOME, CLIENTE_DOCUMENTO, VALOR_TOTAL, RESUMO, SITUACAO, TENTATIVAS, DATA_CADASTRO)
        VALUES (:empresa, :numero, :situacao, :forma, :envio, :modificado, :criado, :nome, :doc, :total, :resumo, 'P', 0, NOW())
        ON DUPLICATE KEY UPDATE SITUACAO_LOJA = VALUES(SITUACAO_LOJA), FORMA_PAGAMENTO = VALUES(FORMA_PAGAMENTO), ENVIO_ID = IFNULL(VALUES(ENVIO_ID), ENVIO_ID),
            DATA_PEDIDO_LOJA = VALUES(DATA_PEDIDO_LOJA), CLIENTE_NOME = VALUES(CLIENTE_NOME), CLIENTE_DOCUMENTO = IFNULL(VALUES(CLIENTE_DOCUMENTO), CLIENTE_DOCUMENTO),
            VALOR_TOTAL = VALUES(VALOR_TOTAL), RESUMO = VALUES(RESUMO)`, repl);
    return registroDo(conf.empresaId, pedido.numero);
}

async function marcar(id, campos, transaction = null) {
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_lojaintegrada SET ${sets.join(', ')}, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { ...campos, id }, transaction);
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
        PROXIMA_TENTATIVA: tentativas < MAX_TENTATIVAS && espera ? horaLocal(espera) : null,
        DATA_MODIFICACAO_LOJA: conversao.dataLoja(pedido.data_modificacao),
    });
    return { resultado: 'erro', pendencia: textoPendencia(lista) };
}

// ------------------------------------------------------------------------------------------------- cadastros do pedido

/**
 * Itens → produtos do SAX. Pelo código do produto na loja (produto_lojaintegrada_ids da empresa, como o desktop) e, sem
 * ele, pelo SKU; não achando, pelo serviço padronizado (padronizado_lojaintegrada_ids), que vira os produtos dele.
 * Devolve { linhas: [{ produto, quantidade, unitario, padronizado, nome }], problemas }.
 */
async function produtosDosItens(empresaId, itens) {
    const codigos = [...new Set(itens.flatMap((i) => [i.id_loja, i.sku]).filter(Boolean))];
    const problemas = [];
    const linhas = [];
    if (!codigos.length) return { linhas, problemas: itens.length ? ['Itens do pedido sem código do produto na loja'] : [] };
    const prods = await consultar(`SELECT TRIM(i.LOJAINTEGRADA_ID) AS codigo, i.PRODUTO_ID AS produto FROM ${B('publico')}.produto_lojaintegrada_ids i
        JOIN ${B('publico')}.cad_prod p ON p.CODIGO = i.PRODUTO_ID WHERE i.EMPRESA_ID = :empresa AND TRIM(i.LOJAINTEGRADA_ID) IN (:codigos)`, { empresa: Number(empresaId), codigos });
    const pads = await consultar(`SELECT TRIM(i.LOJAINTEGRADA_ID) AS codigo, i.PADRONIZADO_ID AS padronizado FROM ${B('publico')}.padronizado_lojaintegrada_ids i
        WHERE i.EMPRESA_ID = :empresa AND TRIM(i.LOJAINTEGRADA_ID) IN (:codigos)`, { empresa: Number(empresaId), codigos });
    const achar = (lista, campo, codigo) => [...new Set(lista.filter((l) => l.codigo === codigo).map((l) => Number(l[campo])))];
    const consulta = require('../../vendas/padronizado/consulta');
    for (const it of itens) {
        let encontrado = false;
        for (const codigo of [it.id_loja, it.sku].filter(Boolean)) {
            const p = achar(prods, 'produto', codigo);
            if (p.length > 1) { problemas.push(`Código ${codigo} (${it.nome}) ligado a mais de um produto (${p.join(', ')}): deixe o código em um produto só`); encontrado = true; break; }
            if (p.length === 1) { linhas.push({ produto: p[0], quantidade: it.quantidade, unitario: it.unitario, padronizado: 0, nome: it.nome }); encontrado = true; break; }
            const s = achar(pads, 'padronizado', codigo);
            if (s.length > 1) { problemas.push(`Código ${codigo} (${it.nome}) ligado a mais de um serviço padronizado (${s.join(', ')})`); encontrado = true; break; }
            if (s.length === 1) {
                const filhos = (await consulta.itens(s[0])).filter((f) => f.produto > 0 && f.quantidade > 0);
                if (!filhos.length) problemas.push(`Serviço padronizado ${s[0]} (${it.nome}) sem produtos cadastrados`);
                else {
                    // Valor da loja rateado pelos produtos do padronizado, na proporção do valor de cada um no cadastro
                    const totalPad = filhos.reduce((x, f) => x + (f.valor_total || f.valor_unitario * f.quantidade), 0) || filhos.length;
                    const valorLoja = r2(it.unitario * it.quantidade);
                    let resto = valorLoja;
                    filhos.forEach((f, k) => {
                        const peso = (f.valor_total || f.valor_unitario * f.quantidade) || (totalPad === filhos.length ? 1 : 0);
                        const parte = k === filhos.length - 1 ? resto : r2(valorLoja * (peso / totalPad));
                        resto = r2(resto - parte);
                        const qtd = f.quantidade * it.quantidade;
                        linhas.push({ produto: f.produto, quantidade: qtd, unitario: qtd ? Math.round((parte / qtd) * 1e7) / 1e7 : 0, padronizado: s[0], nome: f.produto_nome });
                    });
                }
                encontrado = true;
                break;
            }
        }
        if (!encontrado) {
            problemas.push(`Produto não encontrado: código ${it.id_loja || it.sku} (${it.nome}). Ligue o código ao produto em Produtos > Mais ações > Loja Integrada`);
        }
    }
    return { linhas, problemas };
}

/** Vendedor: o do cupom (vendedores_sax_lojaintegrada da integração, como o desktop) ou o padrão. */
async function vendedorDoPedido(conf, pedido, avisos) {
    const cupom = conversao.cupom(pedido);
    if (cupom && conf.id) {
        const [v] = await consultar(`SELECT v.USUARIO_ID AS codigo FROM ${B('principal')}.vendedores_sax_lojaintegrada v
            JOIN ${B('publico')}.cad_vend c ON c.CODIGO = v.USUARIO_ID
           WHERE v.INTEGRACAO_LOJAINTEGRADA_ID = :integracao AND UPPER(TRIM(v.LOJAINTEGRADA_ID)) = :cupom ORDER BY v.ID LIMIT 1`,
        { integracao: conf.id, cupom: cupom.toUpperCase() });
        if (v) return Number(v.codigo);
        if (avisos) avisos.push(`Cupom ${cupom} sem vendedor ligado: entrou com o vendedor padrão`);
    }
    return Number(conf.vendedorPadrao) || 0;
}

async function setorDoPedido(conf) {
    if (conf.setorPedido) return conf.setorPedido;
    if (!conf.id) return 0;
    const [s] = await consultar(`SELECT SETOR_ESTOQUE_ID AS setor FROM ${B('principal')}.integracao_lojaintegrada_set_es
        WHERE INTEGRACAO_LOJAINTEGRADA_ID = :integracao ORDER BY ID LIMIT 1`, { integracao: conf.id });
    return s ? Number(s.setor) || 0 : 0;
}

/** Transportadora: pelo estado (fornecedor_lojaintegrada_estado), pela forma de envio (cad_forn.LOJAINTEGRADA_ID) ou a padrão. */
async function transportadoraDoPedido(conf, pedido) {
    const e = conversao.envio(pedido);
    const uf = (conversao.endereco(pedido.endereco_entrega) || {}).estado || '';
    if (conf.transportadoraPorEstado && uf) {
        const [t] = await consultar(`SELECT f.FORNECEDOR_ID AS codigo FROM ${B('publico')}.fornecedor_lojaintegrada_estado f
            WHERE UPPER(TRIM(f.ESTADO)) = :uf ORDER BY f.FORNECEDOR_ID LIMIT 1`, { uf });
        if (t) return Number(t.codigo);
    }
    if (e.codigo) {
        const [t] = await consultar(`SELECT CODIGO AS codigo FROM ${B('publico')}.cad_forn WHERE TRIM(LOJAINTEGRADA_ID) = :codigo ORDER BY CODIGO LIMIT 1`, { codigo: e.codigo });
        if (t) return Number(t.codigo);
    }
    return Number(conf.transportadoraPadrao) || 0;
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
 * do cadastro estiver vazio, e então todo junto) — o desktop sobrescrevia o endereço (defeito 13). Novo: cadastrado
 * pelo serviço de clientes, com o endereço de entrega (como o desktop) e o e-mail.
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
                descricao: `${atual.apelido || atual.nome}: dados vazios preenchidos pelo pedido da Loja Integrada`,
            });
        }
        return { codigo: Number(atual.codigo), criado: false };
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
    if (dados.sexo && Cliente && Cliente.rawAttributes && Cliente.rawAttributes.sexo) novo.sexo = dados.sexo;
    if (dados.nascimento && Cliente && Cliente.rawAttributes && Cliente.rawAttributes.data_nascimento) novo.data_nascimento = dados.nascimento;
    for (const [nome, attr] of Object.entries((Cliente && Cliente.rawAttributes) || {})) {
        if (nome === 'codigo' || attr.allowNull !== false || novo[nome] !== undefined) continue;
        novo[nome] = /INT|DECIMAL|FLOAT|DOUBLE/.test(String(attr.type && attr.type.key)) ? 0 : '';
    }
    const criado = await require('../../geral/cliente').create(novo);
    const codigo = Number(criado && criado.codigo);
    await auditoria.registrar(reqSistema(req), {
        tabela: 'cad_clie', entidade: 'Cliente', registroId: codigo, acao: 'I', antes: null,
        depois: Object.fromEntries(Object.keys(ROTULOS_CLIENTE).map((k) => [k, novo[k]])), rotulos: ROTULOS_CLIENTE,
        descricao: `${dados.apelido || dados.nome}: cadastrado pelo pedido da Loja Integrada`,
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
    const entrega = conversao.endereco(pedido.endereco_entrega) || {};
    if (!entrega.endereco || !entrega.cep) problemas.push('Pedido sem endereço de entrega (endereço e CEP)');
    const itens = conversao.itens(pedido);
    if (!itens.length) problemas.push('Pedido sem produtos');
    const { linhas, problemas: pItens } = await produtosDosItens(conf.empresaId, itens);
    problemas.push(...pItens);
    const vendedor = await vendedorDoPedido(conf, pedido, avisos);
    if (!vendedor) problemas.push('Sem vendedor: configure o vendedor padrão na integração');
    const setor = await setorDoPedido(conf);
    if (!setor) problemas.push('Sem setor de estoque: configure o setor dos pedidos ou os setores de estoque na integração');
    const transacao = await require('../../fiscal/tributacao/transacao_venda').codigoDoParametro(conf.empresaId);
    if (situacao === 'AI' && !transacao) problemas.push('Pedido pago sem transação de venda: preencha a transação padrão em Empresas > Parâmetros da empresa > Vendas');
    if (!ctx.regras) ctx.regras = await pagamento.regrasDaEmpresa(conf.empresaId, { configuracao: conf });
    const pg = pagamento.calcular(pedido, ctx.regras, { hoje: (conversao.dataLoja(pedido.data_criacao) || horaLocal()).slice(0, 10) });
    if (pg.pendencias.includes(pagamento.PENDENCIA_SEM_TIPO)) problemas.push(pagamento.PENDENCIA_SEM_TIPO);
    else avisos.push(...pg.pendencias);
    if (problemas.length) throw new Pendencia(problemas);

    const produtos = linhas.map((l, i) => ({
        sequencia: i + 1, produto: l.produto, quantidade: l.quantidade, unitario: l.unitario, desconto: 0, bruto: r2(l.quantidade * l.unitario), impostos: {}, padronizado: l.padronizado,
    }));
    const bloqueados = await require('../../precos').bloqueio.conferir(produtos.map((p) => p.produto));
    if (bloqueados.length) throw new Pendencia(bloqueados);

    const env = conversao.envio(pedido);
    const v = vendas();
    const criado = (conversao.dataLoja(pedido.data_criacao) || horaLocal()).slice(0, 10);
    const cab = {
        FILIAL: conf.empresaId, VENDEDOR: vendedor, SETOR: setor, TABELA_PRECO_ID: conf.tabelaPrecoPedido || 0,
        FORMA_PAGAMENTO: pg.forma_pagamento_id || conf.formaPagamentoPadrao || 0, TRANSPORTADORA: await transportadoraDoPedido(conf, pedido), FRETE: conf.fretePedido || 'C',
        VALOR_FRETE: env.valor, ADIC_FINANCEIRO: pg.acrescimo,
        ID_INTERNA: String(pedido.numero).slice(0, 40), COD_EXTERNO: Number(String(pedido.numero).replace(/\D/g, '')) || 0,
        LOJA_INTEGRADA: 'S', LOJA_INTEGRADA_ENVIO_ID: env.id || 0, MARKETPLACE: 'S',
        DATA_ATUALIZACAO_INTEGRACAO: conversao.dataLoja(pedido.data_modificacao),
        ...(env.prazo ? { PREVISAO_ENTREGA: somaDias(criado, env.prazo) } : {}),
        OBSERVACOES: v.paraLatin1(`Pedido ${pedido.numero} da Loja Integrada${env.nome ? ` - envio: ${env.nome}` : ''}${conversao.cupom(pedido) ? ` - cupom: ${conversao.cupom(pedido)}` : ''}`).slice(0, 60000),
        ENDERECO_CLI: entrega.endereco || '', NUMERO_CLI: entrega.numero || '', COMPLEMENTO_CLI: entrega.complemento || '', BAIRRO_CLI: entrega.bairro || '',
        CIDADE_CLI: entrega.cidade || '', ESTADO_CLI: entrega.estado || '', CEP_CLI: entrega.cep || '',
        CODIGO_IBGE_CLI: await codigoIbge(entrega.cidade, entrega.estado), NOME_CLIENTE_ENTREGA: entrega.nome || '',
    };
    for (const k of ['ENDERECO_CLI', 'NUMERO_CLI', 'COMPLEMENTO_CLI', 'BAIRRO_CLI', 'CIDADE_CLI', 'NOME_CLIENTE_ENTREGA']) if (cab[k]) cab[k] = v.paraLatin1(cab[k]);
    const parcelas = pg.parcelas.map((p) => ({ parcela: p.parcela, valor: p.valor, vencimento: p.vencimento, tipo_receb: pg.tipo_recebimento_id }));
    return { situacao, cab, produtos, parcelas, avisos, transacao, pagamento: pg, dadosCli: conversao.dadosCliente(pedido, doc.documento) };
}

async function gravarNovo(conf, pedido, registro, m, ctx) {
    const g = gravacao();
    const v = vendas();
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
        const atual = await registroDo(conf.empresaId, pedido.numero, t, true);
        if (atual && Number(atual.PEDIDO_ID)) return -Number(atual.PEDIDO_ID);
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
            if (p.padronizado) await g.atualizar('pro_orca', { PADRONIZADO: p.padronizado }, { ORCAMENTO: id, SEQUENCIA: p.sequencia }, t);
        }
        await marcar(registro.ID, {
            PEDIDO_ID: id, SITUACAO: 'I', PENDENCIA: textoPendencia(avisos), MENSAGEM: avisos.join('\n') || null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
            DATA_MODIFICACAO_LOJA: conversao.dataLoja(pedido.data_modificacao),
        }, t);
        return id;
    });
    if (codigo < 0) return { resultado: 'sem_mudanca', pedido_id: -codigo };

    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (versao && versao.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(versao.versao).slice(0, 40) });
    const resumoLog = await gravacao().resumoParaLog(codigo).catch(() => null);
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: m.situacao === 'AI' ? 'Pedido de venda' : 'Orçamento de venda', registroId: codigo, acao: 'I', depois: resumoLog,
        descricao: `nº ${codigo} incluído pela integração Loja Integrada (pedido ${pedido.numero} da loja)${cliente.criado ? '; cliente cadastrado' : ''}`,
    });
    return { resultado: 'importado', pedido_id: codigo, situacao: m.situacao, cliente_criado: cliente.criado, pendencia: textoPendencia(avisos) };
}

/** Pedido que o desktop já tinha importado (antes de a empresa passar para a web): só liga a linha a ele. */
async function adotarDoDesktop(conf, pedido, registro) {
    const [o] = await consultar(`SELECT CODIGO AS codigo FROM ${B('principal')}.cad_orca
        WHERE LOJA_INTEGRADA = 'S' AND FILIAL = :empresa AND TRIM(ID_INTERNA) = :numero ORDER BY CODIGO DESC LIMIT 1`,
    { empresa: conf.empresaId, numero: String(pedido.numero) });
    if (!o) return null;
    await marcar(registro.ID, {
        PEDIDO_ID: Number(o.codigo), SITUACAO: 'I', PENDENCIA: null, MENSAGEM: 'Pedido já importado pelo MaestriaTech desktop', TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
        DATA_MODIFICACAO_LOJA: conversao.dataLoja(pedido.data_modificacao),
    });
    const versao = await require('../../vendas/pedido_versao').calcular(Number(o.codigo)).catch(() => null);
    if (versao && versao.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(versao.versao).slice(0, 40) });
    return { ...registro, PEDIDO_ID: Number(o.codigo), SITUACAO: 'I', VERSAO_PEDIDO: versao && versao.versao ? String(versao.versao).slice(0, 40) : null };
}

/** Orçamento (EA) importado e pago na loja: vira pedido aprovado, se não foi alterado no SAX. */
async function aprovarNoSax(conf, pedido, registro, ctx) {
    const v = vendas();
    const codigo = Number(registro.PEDIDO_ID);
    const r = await v.registroParaAcao(codigo);
    if (!r) return marcarAviso(registro, pedido, `Pago na loja, mas o orçamento ${codigo} não existe mais no MaestriaTech`);
    if (r.situacao !== 'EA' || conf.pagosComo === 'ORCAMENTO') return marcarImportado(registro, pedido);
    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    const alterado = !versao || !registro.VERSAO_PEDIDO || versao.versao !== registro.VERSAO_PEDIDO;
    if (alterado) return marcarAviso(registro, pedido, `Pago na loja, mas o orçamento ${codigo} foi alterado no MaestriaTech depois da importação: aprove-o pela tela de Orçamentos`);
    if (!ctx.regras) ctx.regras = await pagamento.regrasDaEmpresa(conf.empresaId, { configuracao: conf });
    const pg = pagamento.calcular(pedido, ctx.regras, { hoje: (conversao.dataLoja(pedido.data_criacao) || horaLocal()).slice(0, 10) });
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
        await marcar(registro.ID, { SITUACAO: 'I', PENDENCIA: textoPendencia(pg.pendencias.filter((x) => x !== pagamento.PENDENCIA_SEM_TIPO)), DATA_MODIFICACAO_LOJA: conversao.dataLoja(pedido.data_modificacao) }, t);
        return true;
    });
    if (!ok) return marcarImportado(registro, pedido);
    const nova = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (nova && nova.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(nova.versao).slice(0, 40) });
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: 'Pedido de venda', registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES.EA, data_pedido: '' }, depois: { situacao: v.SITUACOES.AI, data_pedido: v.dataBr(quando.data) },
        descricao: `nº ${codigo} aprovado pela integração Loja Integrada: pedido ${pedido.numero} pago na loja`,
    });
    return { resultado: 'aprovado', pedido_id: codigo };
}

/** Cancelado na loja: cancela no SAX o que não foi faturado nem separado; senão, pendência. */
async function cancelarNoSax(conf, pedido, registro, ctx) {
    const v = vendas();
    const codigo = Number(registro.PEDIDO_ID);
    if (!conf.cancelarNoSax) return marcarAviso(registro, pedido, `Cancelado na loja: cancele o pedido ${codigo} no MaestriaTech (a opção "Cancelar no MaestriaTech os pedidos cancelados na loja" está desligada)`);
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
        await v.gravarObservacao(codigo, Number(ctx.req && ctx.req.userId) || 0, `Motivo do cancelamento : pedido ${pedido.numero} cancelado na Loja Integrada`, quando, t);
        // O SAX não devolve o cancelamento para a loja (ele veio de lá)
        await marcar(registro.ID, { SITUACAO: 'C', PENDENCIA: null, RETORNO_SITUACAO: 'pedido_cancelado', DATA_MODIFICACAO_LOJA: conversao.dataLoja(pedido.data_modificacao) }, t);
        return { cancelado: true, antes: atual };
    });
    if (r.aviso) return marcarAviso(registro, pedido, r.aviso);
    if (r.ja) {
        await marcar(registro.ID, { SITUACAO: 'C', DATA_MODIFICACAO_LOJA: conversao.dataLoja(pedido.data_modificacao) });
        return { resultado: 'sem_mudanca', pedido_id: codigo };
    }
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: v.entidade(r.antes), registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES[r.antes.situacao], motivo: '' },
        depois: { situacao: v.SITUACOES.CA, data_cancelamento: v.dataBr(quando.data), motivo: `Pedido ${pedido.numero} cancelado na Loja Integrada` },
        descricao: `nº ${codigo} cancelado pela integração Loja Integrada (cancelado na loja)`,
    });
    return { resultado: 'cancelado', pedido_id: codigo };
}

async function marcarAviso(registro, pedido, aviso) {
    await marcar(registro.ID, { SITUACAO: 'I', PENDENCIA: textoPendencia([aviso]), MENSAGEM: aviso, DATA_MODIFICACAO_LOJA: conversao.dataLoja(pedido.data_modificacao) });
    return { resultado: 'pendencia', pedido_id: Number(registro.PEDIDO_ID), pendencia: aviso };
}
async function marcarImportado(registro, pedido) {
    await marcar(registro.ID, { SITUACAO: 'I', DATA_MODIFICACAO_LOJA: conversao.dataLoja(pedido.data_modificacao) });
    return { resultado: 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) };
}

/**
 * Um pedido da loja (JSON completo do GET /v1/pedido/{numero}). ctx: { http, req, forcar, regras }.
 * Devolve { resultado: importado | aprovado | cancelado | pendencia | erro | sem_mudanca | ignorado, ... }.
 */
async function processarPedido(conf, pedido, ctx = {}) {
    let registro = await registrarLeitura(conf, pedido);
    const alteradoEm = conversao.dataLoja(pedido.data_modificacao);
    if (!ctx.forcar && ['I', 'C', 'G'].includes(registro.SITUACAO) && registro.DATA_MODIFICACAO_LOJA && registro.DATA_MODIFICACAO_LOJA === alteradoEm) {
        return { resultado: 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) || null };
    }
    if (registro.SITUACAO === 'G' && !ctx.forcar) return { resultado: 'ignorado' };
    if (!ctx.forcar && registro.SITUACAO === 'E' && registro.DATA_MODIFICACAO_LOJA === alteradoEm && registro.PODE_TENTAR !== 'S') {
        return { resultado: 'sem_mudanca', pedido_id: null };
    }
    const situacaoLoja = pagamento.situacaoDaLoja(pedido);
    try {
        if (!Number(registro.PEDIDO_ID)) registro = (await adotarDoDesktop(conf, pedido, registro)) || registro;
        if (Number(registro.PEDIDO_ID)) {
            if (situacaoLoja === 'cancelado') return await cancelarNoSax(conf, pedido, registro, ctx);
            if (situacaoLoja === 'pago') return await aprovarNoSax(conf, pedido, registro, ctx);
            return await marcarImportado(registro, pedido);
        }
        if (situacaoLoja === 'cancelado') {
            await marcar(registro.ID, { SITUACAO: 'C', PENDENCIA: null, PROXIMA_TENTATIVA: null, MENSAGEM: 'Cancelado na loja antes de entrar no MaestriaTech', DATA_MODIFICACAO_LOJA: alteradoEm });
            return { resultado: 'cancelado', pedido_id: null };
        }
        const situacao = conversao.situacaoSax(situacaoLoja, conf);
        if (!situacao) {
            // Situação que não entra (ex.: aguardando pagamento com "importar orçamentos" desligado): fica aguardando
            await marcar(registro.ID, {
                SITUACAO: 'P', PENDENCIA: null, PROXIMA_TENTATIVA: null, DATA_MODIFICACAO_LOJA: alteradoEm,
                MENSAGEM: `Situação na loja "${pagamento.codigoSituacao(pedido) || 'sem situação'}" não é importada pela configuração da integração`,
            });
            return { resultado: 'ignorado' };
        }
        const m = await montar(conf, pedido, ctx, situacao);
        return await gravarNovo(conf, pedido, registro, m, ctx);
    } catch (erro) {
        if (!(erro instanceof Pendencia)) console.error(`[lojaintegrada] pedido ${pedido.numero}:`, erro && erro.message);
        registro = (await registroDo(conf.empresaId, pedido.numero)) || registro;
        if (Number(registro.PEDIDO_ID)) return marcarAviso(registro, pedido, erro instanceof Pendencia ? erro.message : `Erro: ${erro.message}`);
        return registrarErro(registro, pedido, erro);
    }
}

// ------------------------------------------------------------------------------------------------- importação

async function gravarUltimaLeitura(conf, data) {
    await executar(`UPDATE ${B('principal')}.integracao_lojaintegrada SET DATA_HORA_ULTIMO_PEDIDO = :data
        WHERE EMPRESA_ID = :empresa AND (DATA_HORA_ULTIMO_PEDIDO IS NULL OR DATA_HORA_ULTIMO_PEDIDO < :data)`, { data, empresa: conf.empresaId });
}

function novoResumo() {
    return { lidos: 0, importados: 0, aprovados: 0, cancelados: 0, com_pendencia: 0, com_erro: 0, sem_mudanca: 0, ignorados: 0, mensagens: [] };
}
function contar(resumo, r, numero) {
    resumo.lidos += 1;
    const chave = { importado: 'importados', aprovado: 'aprovados', cancelado: 'cancelados', pendencia: 'com_pendencia', erro: 'com_erro', sem_mudanca: 'sem_mudanca', ignorado: 'ignorados' }[r.resultado];
    if (chave) resumo[chave] += 1;
    if (r.resultado === 'importado' && r.pendencia) resumo.com_pendencia += 1;
    if ((r.resultado === 'erro' || r.resultado === 'pendencia') && resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${numero}: ${r.pendencia}`);
}

/** Importa os pedidos alterados na loja (rotina ou "Sincronizar pedidos"). opcoes: { req, http (testes), agora }. */
async function importar(conf, { req = null, http = null, agora = null } = {}) {
    if (!conf || !conf.ativo) throw new ErroImportacao('A integração Loja Integrada desta empresa está desligada.');
    if (conf.processadoPor !== 'WEB') throw new ErroImportacao('Os pedidos desta empresa são importados pelo MaestriaTech desktop. Para importar pelo MaestriaTech, escolha "MaestriaTech" em "Quem processa" na tela da integração.');
    if (!conf.importarPagos && !conf.importarAguardando) throw new ErroImportacao('Nenhuma situação de pedido está marcada para importar (pagos ou aguardando pagamento) na tela da integração.');
    const chave = `${prefixo()}:${conf.empresaId}`;
    if (emAndamento.has(chave)) throw new ErroImportacao('A importação de pedidos desta empresa já está em andamento. Aguarde alguns instantes.');
    emAndamento.add(chave);
    const resumo = novoResumo();
    try {
        const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'pedidos' });
        const ctx = { http: cliente, req, regras: null };
        const inicio = agora || horaLocal();
        const desde = conf.ultimaLeituraPedidos ? menosMinutos(conf.ultimaLeituraPedidos, FOLGA_MINUTOS) : menosMinutos(inicio, DIAS_INICIAIS * 1440);
        const { objects } = await cliente.listarTodos('pedido/search/', { since_atualizado: desde.replace(' ', 'T') });
        let maior = null;
        const numeros = [...new Set(objects.map((o) => Number(o && o.numero)).filter((x) => x > 0))].sort((a, b) => a - b);
        for (const numero of numeros) {
            let pedido;
            try {
                pedido = await cliente.chamar('GET', `pedido/${numero}`);
            } catch (erro) {
                resumo.lidos += 1; resumo.com_erro += 1;
                if (resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${numero}: ${erro.message}`);
                continue;
            }
            if (!pedido || !Number(pedido.numero)) continue;
            contar(resumo, await processarPedido(conf, pedido, ctx), numero);
            const d = conversao.dataLoja(pedido.data_modificacao);
            if (d && (!maior || d > maior)) maior = d;
        }
        if (maior) await gravarUltimaLeitura(conf, maior);
        // Novas tentativas dos pedidos com erro (sem mudança na loja não voltam na leitura incremental)
        const repetir = await consultar(`SELECT NUMERO AS numero FROM ${B('principal')}.pedido_lojaintegrada
            WHERE EMPRESA_ID = :empresa AND SITUACAO = 'E' AND TENTATIVAS < :max AND PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW()
            ORDER BY PROXIMA_TENTATIVA LIMIT 50`, { empresa: conf.empresaId, max: MAX_TENTATIVAS });
        for (const { numero } of repetir) {
            try {
                const pedido = await cliente.chamar('GET', `pedido/${Number(numero)}`);
                contar(resumo, await processarPedido(conf, pedido, { ...ctx, forcar: true }), numero);
            } catch (erro) {
                resumo.mensagens.push(`Pedido ${numero}: ${erro.message}`);
            }
        }
        return resumo;
    } finally {
        emAndamento.delete(chave);
    }
}

/** Reprocessa pedidos já lidos (linhas de pedido_lojaintegrada da mesma empresa), zerando as tentativas. */
async function reprocessar(conf, registros, { req = null, http = null } = {}) {
    const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'reprocessar' });
    const ctx = { http: cliente, req, regras: null, forcar: true };
    const resultados = [];
    for (const reg of registros) {
        await marcar(reg.ID, { TENTATIVAS: 0, PROXIMA_TENTATIVA: null, USUARIO_ID: Number(req && req.userId) || null });
        try {
            const pedido = await cliente.chamar('GET', `pedido/${Number(reg.NUMERO)}`);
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
            if (r.lidos) console.log(`[lojaintegrada] empresa ${conf.empresaId}: ${r.lidos} pedido(s) lido(s), ${r.importados} importado(s), ${r.com_erro} com erro`);
        } catch (erro) {
            if (!(erro instanceof ErroImportacao)) console.error(`[lojaintegrada] pedidos da empresa ${conf.empresaId}:`, erro.message);
        }
    }
}

module.exports = {
    importar, reprocessar, processarPedido, montar, resolverCliente, produtosDosItens, vendedorDoPedido, setorDoPedido, transportadoraDoPedido,
    ajustarParcelas, rotina, Pendencia, ErroImportacao, SITUACOES, MAX_TENTATIVAS, ESPERAS_MINUTOS, FOLGA_MINUTOS, DIAS_INICIAIS, textoPendencia,
};
