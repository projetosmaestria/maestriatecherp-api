const { QueryTypes } = require('sequelize');
const conversao = require('./conversao');
const faturamento = require('./faturamento');

/*
 * AnyMarket — importação dos pedidos (docs/integracao_anymarket/, decisões 2 e 4 a 10 e 14). Mesmo desenho da Loja
 * Integrada (services/integracao/lojaintegrada/pedidos.js), com as regras do desktop (uIntegracaoAnyMarket.pas
 * getPedidosAnyMarket) e os defeitos dele corrigidos:
 *
 * Leitura pelo feed (decisão 2): GET /v2/orders/feeds?limit=100 → para cada { id, token }: GET /v2/orders/{id} →
 * grava no SAX → PUT /v2/orders/feeds/{id} com { token } (confirmação SÓ depois de gravar; com "Remover pedidos da fila"
 * desligado, como no desktop, o feed não é confirmado). Pedido com erro não é confirmado: fica em pedido_anymarket com
 * novas tentativas em 5, 15, 60 e 240 minutos (até MAX_TENTATIVAS) e o token do feed guardado; esgotadas as tentativas,
 * o feed é confirmado e o pedido espera o "Importar de novo" da tela.
 *
 * Controle: cada pedido lido vira uma linha de principal.pedido_anymarket (única por empresa + id da AnyMarket), ligada ao
 * cad_orca por PEDIDO_ID. Pedido que o DESKTOP já importou (cad_orca.ANYMARKET = 'S', mesma FILIAL e ID_INTERNA = id) é
 * adotado: a linha passa a apontar para ele e nada é gravado de novo (o desktop reimportava o pedido sem nota).
 *   SITUACAO  AGUARDANDO · IMPORTADO · COM_ERRO (não gravado; novas tentativas) · DESCARTADO (pelo usuário ou Full sem
 *             endereço com a opção do desktop) · CANCELADO
 *
 * Situação (decisão 5): PENDING → EA; PAID_WAITING_SHIP → AI (ou EA com "pagos entram como orçamento"); orçamento
 * importado e pago depois → AI, se não foi alterado no SAX (versão conferida); CANCELED → cancela no SAX o que não foi
 * faturado nem separado (orçamento com "Sincronizar cancelados"; pedido aprovado só com "Cancelar pedidos aprovados");
 * Full (fulfillment com INVOICED/PAID_WAITING_DELIVERY/CONCLUDED) → AI; da Magalu e do Mercado Livre, com "Faturar o Full
 * automaticamente", faturado logo depois de gravar (etapa 3, faturamento.js); os demais com o aviso "faturar manualmente".
 *
 * Gravação: as peças da gravação única do pedido (controllers/vendas/pedido_venda_gravacao.js `interno`) numa transação:
 * cad_orca + pro_orca + par_orca, impostos (o motor rateia frete e outras despesas nos itens pelo líquido), códigos
 * conferidos, auditoria. Cliente antes (decisão 6: o existente só recebe os dados vazios; a entrega vai só no pedido).
 */

const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const LIMITE_FEED = 100;
const MAX_LOTES_FEED = 10;
const SITUACOES = { AGUARDANDO: 'Aguardando', IMPORTADO: 'Importado', COM_ERRO: 'Com erro', DESCARTADO: 'Descartado', CANCELADO: 'Cancelado' };
const PENDENCIA_INTERMEDIADOR = 'Intermediador sem cadastro';
const AVISO_FULL = 'Pedido Full (enviado pelo marketplace): faturar manualmente';
const UF_CODIGO = {
    RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17, MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29,
    MG: 31, ES: 32, RJ: 33, SP: 35, PR: 41, SC: 42, RS: 43, MS: 50, MT: 51, GO: 52, DF: 53,
};

class Pendencia extends Error {
    constructor(mensagens) {
        const lista = Array.isArray(mensagens) ? mensagens : [mensagens];
        super(lista.join(' · '));
        this.lista = lista;
    }
}
class ErroImportacao extends Error {
    constructor(mensagem, status = 409) { super(mensagem); this.status = status; }
}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const texto = (v) => String(v ?? '').trim();
const emAndamento = new Set();
const travasPedido = new Map(); // `${prefixo}:${empresa}:${id}` → promessa do processamento em andamento

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const prefixo = () => require('../../../utils/banco_empresa').prefixo();
const gravacao = () => require('../../../controllers/vendas/pedido_venda_gravacao').interno;
const vendas = () => require('../../../controllers/vendas/pedido_venda').interno;
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB ANYMARKET' };

/**
 * Usuário gravado no pedido (cad_orca.LIG_ID_USUARIO, chave estrangeira para cad_vend): o logado ("Sincronizar agora",
 * "Reprocessar") ou, na rotina e nas notificações (sem login), o vendedor do pedido e, sem ele, o primeiro supervisor ativo
 * (o desktop grava o usuário logado no serviço e usa o supervisor nos cálculos). Sem nenhum: 0, como antes.
 */
const supervisores = new Map();
async function usuarioDaGravacao(ctx, vendedor = 0) {
    const logado = Number(ctx && ctx.req && ctx.req.userId);
    if (logado) return logado;
    if (Number(vendedor)) return Number(vendedor);
    const k = prefixo();
    if (!supervisores.has(k)) {
        const [s] = await consultar(`SELECT CODIGO AS codigo FROM ${B('publico')}.cad_vend WHERE SUPERVISOR = 'S' AND IFNULL(ATIVO, 'S') = 'S'
            AND IFNULL(INTEGRACAO, 'N') <> 'S' ORDER BY CODIGO LIMIT 1`);
        supervisores.set(k, Number(s && s.codigo) || 0);
    }
    return supervisores.get(k);
}

function horaLocal(somaMin = 0) {
    const d = new Date(Date.now() + somaMin * 60000);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const textoPendencia = (lista) => {
    const t = [...new Set((lista || []).filter(Boolean))].join(' · ');
    return t ? (t.length > 200 ? `${t.slice(0, 197)}...` : t) : null;
};

// ------------------------------------------------------------------------------------------------- pedido_anymarket

async function registroDo(empresaId, anymarketId, transaction = null, travar = false) {
    const [l] = await consultar(`SELECT ID, EMPRESA_ID, ANYMARKET_ID, PEDIDO_ID, SITUACAO, STATUS_ANYMARKET, PENDENCIA, AVISOS, TENTATIVAS, VERSAO_PEDIDO,
            FEED_TOKEN, IF(PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW(), 'S', 'N') AS PODE_TENTAR
          FROM ${B('principal')}.pedido_anymarket WHERE EMPRESA_ID = :empresa AND ANYMARKET_ID = :id ${travar ? 'FOR UPDATE' : ''}`,
    { empresa: Number(empresaId), id: Number(anymarketId) }, transaction);
    return l || null;
}

async function registrarLeitura(conf, pedido, feedToken = null) {
    const doc = conversao.documentoDoPedido(pedido, conf).documento;
    const r = conversao.resumo(pedido, { documento: doc });
    const repl = {
        empresa: conf.empresaId, id: Number(pedido.id), token: feedToken ? String(feedToken).slice(0, 100) : null,
        status: texto(pedido.status).slice(0, 30) || null, mp: texto(pedido.marketPlace).slice(0, 50) || null,
        numero: texto(pedido.marketPlaceNumber).slice(0, 60) || null, conta: texto(pedido.accountName).slice(0, 100) || null,
        full: conversao.ehFull(pedido) ? 'S' : 'N', criado: conversao.dataBrasilia(pedido.createdAt),
        nome: String(r.cliente.nome || '').slice(0, 100) || null, doc: r.cliente.documento || null, total: r2(pedido.total), resumo: JSON.stringify(r),
    };
    await executar(`INSERT INTO ${B('principal')}.pedido_anymarket (EMPRESA_ID, ANYMARKET_ID, FEED_TOKEN, STATUS_ANYMARKET, MARKETPLACE, MARKETPLACE_NUMERO,
            CONTA, FULFILLMENT, DATA_PEDIDO_ANYMARKET, DATA_ATUALIZACAO_ANYMARKET, CLIENTE_NOME, CLIENTE_DOCUMENTO, VALOR_TOTAL, RESUMO, SITUACAO, TENTATIVAS, DATA_CADASTRO)
        VALUES (:empresa, :id, :token, :status, :mp, :numero, :conta, :full, :criado, NOW(), :nome, :doc, :total, :resumo, 'AGUARDANDO', 0, NOW())
        ON DUPLICATE KEY UPDATE FEED_TOKEN = IFNULL(VALUES(FEED_TOKEN), FEED_TOKEN), MARKETPLACE = VALUES(MARKETPLACE),
            MARKETPLACE_NUMERO = VALUES(MARKETPLACE_NUMERO), CONTA = VALUES(CONTA), FULFILLMENT = VALUES(FULFILLMENT),
            DATA_PEDIDO_ANYMARKET = VALUES(DATA_PEDIDO_ANYMARKET), DATA_ATUALIZACAO_ANYMARKET = NOW(), CLIENTE_NOME = VALUES(CLIENTE_NOME),
            CLIENTE_DOCUMENTO = IFNULL(VALUES(CLIENTE_DOCUMENTO), CLIENTE_DOCUMENTO), VALOR_TOTAL = VALUES(VALOR_TOTAL), RESUMO = VALUES(RESUMO)`, repl);
    return registroDo(conf.empresaId, pedido.id);
}

async function marcar(id, campos, transaction = null) {
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_anymarket SET ${sets.join(', ')}, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { ...campos, id }, transaction);
}

async function registrarErro(registro, pedido, erro) {
    const tentativas = Math.min(255, (Number(registro.TENTATIVAS) || 0) + 1);
    const espera = ESPERAS_MINUTOS[tentativas - 1];
    const lista = erro instanceof Pendencia ? erro.lista : [`Erro ao importar: ${erro && erro.message ? erro.message : erro}`];
    await marcar(registro.ID, {
        SITUACAO: 'COM_ERRO', PENDENCIA: textoPendencia(lista), MENSAGEM: lista.join('\n').slice(0, 5000), TENTATIVAS: tentativas,
        PROXIMA_TENTATIVA: tentativas < MAX_TENTATIVAS && espera ? horaLocal(espera) : null, STATUS_ANYMARKET: texto(pedido.status).slice(0, 30) || null,
    });
    return { resultado: 'erro', pendencia: textoPendencia(lista), esgotado: tentativas >= MAX_TENTATIVAS };
}

// ------------------------------------------------------------------------------------------------- cadastros do pedido

/**
 * Códigos do item para procurar o produto, como o desktop (SINCRONIZAR_PRODUTO_PEDIDO):
 *   SKU        → sku.partnerId (TIPO_CODIGO SKU)
 *   PARTNER_ID → sku.id (TIPO_CODIGO ID) e, sem resultado, product.id (TIPO_CODIGO SKU)
 * Os outros códigos entram depois, para o pedido não parar quando o vínculo foi gravado do outro jeito.
 */
function codigosDoItem(item, modo) {
    const lista = modo === 'PARTNER_ID'
        ? [{ codigo: item.sku_id, tipo: 'ID' }, { codigo: item.produto_id, tipo: 'SKU' }, { codigo: item.partner_id, tipo: 'SKU' }]
        : [{ codigo: item.partner_id, tipo: 'SKU' }, { codigo: item.sku_id, tipo: 'ID' }];
    return lista.filter((c) => c.codigo);
}

/**
 * Itens → produtos do SAX (produto_anymarket_ids da empresa) ou kit (padronizado_anymarket_ids, decisão 10: desmembrado
 * nos produtos dele, valor e desconto na proporção do valor de cada um no cadastro). Sem vínculo, o partnerId numérico
 * igual ao código de um produto marcado para a AnyMarket na empresa (o partnerId que o SAX manda ao criar o SKU).
 * Devolve { linhas: [{ produto, quantidade, unitario, desconto, padronizado, nome }], problemas }.
 */
async function produtosDosItens(conf, itens) {
    const problemas = [];
    const linhas = [];
    const codigos = [...new Set(itens.flatMap((i) => [i.partner_id, i.sku_id, i.produto_id]).filter(Boolean))];
    if (!codigos.length) return { linhas, problemas: itens.length ? ['Itens do pedido sem código do produto na AnyMarket'] : [] };
    const prods = await consultar(`SELECT TRIM(i.ANYMARKET_ID) AS codigo, IFNULL(i.TIPO_CODIGO, 'ID') AS tipo, i.PRODUTO_ID AS produto
        FROM ${B('publico')}.produto_anymarket_ids i JOIN ${B('publico')}.cad_prod p ON p.CODIGO = i.PRODUTO_ID
        WHERE (i.EMPRESA_ID = :empresa OR i.EMPRESA_ID IS NULL OR i.EMPRESA_ID = 0) AND TRIM(i.ANYMARKET_ID) IN (:codigos)
        ORDER BY (i.EMPRESA_ID = :empresa) DESC`, { empresa: conf.empresaId, codigos });
    const pads = await consultar(`SELECT TRIM(i.ANYMARKET_ID) AS codigo, IFNULL(i.TIPO_CODIGO, 'SKU') AS tipo, i.PADRONIZADO_ID AS padronizado
        FROM ${B('publico')}.padronizado_anymarket_ids i WHERE i.EMPRESA_ID = :empresa AND TRIM(i.ANYMARKET_ID) IN (:codigos)`, { empresa: conf.empresaId, codigos });
    // Sem vínculo gravado: o partnerId que o SAX manda ao criar o SKU na AnyMarket é o código do produto (como o desktop);
    // vale quando o produto está marcado para a AnyMarket nesta empresa
    const numericos = [...new Set(itens.map((i) => i.partner_id).filter((c) => /^\d{1,10}$/.test(c)).map(Number))];
    const marcados = numericos.length ? new Set((await consultar(`SELECT f.PRODUTO_ID AS produto FROM ${B('publico')}.produto_anymarket_filial f
        JOIN ${B('publico')}.cad_prod p ON p.CODIGO = f.PRODUTO_ID WHERE f.EMPRESA_ID = :empresa AND f.INTEGRAR_ANYMARKET = 'S' AND f.PRODUTO_ID IN (:numericos)`,
    { empresa: conf.empresaId, numericos })).map((l) => Number(l.produto))) : new Set();
    const achar = (lista, campo, c) => [...new Set(lista.filter((l) => l.codigo === c.codigo && l.tipo === c.tipo).map((l) => Number(l[campo])))];
    const consulta = require('../../vendas/padronizado/consulta');
    for (const it of itens) {
        let encontrado = false;
        for (const c of codigosDoItem(it, conf.produtoPedidoPor)) {
            const p = achar(prods, 'produto', c);
            if (p.length > 1) { problemas.push(`Código ${c.codigo} (${it.nome}) ligado a mais de um produto (${p.join(', ')}): deixe o código em um produto só`); encontrado = true; break; }
            if (p.length === 1) {
                linhas.push({ produto: p[0], quantidade: it.quantidade, unitario: it.unitario, desconto: it.desconto, padronizado: 0, nome: it.nome });
                encontrado = true;
                break;
            }
            const s = achar(pads, 'padronizado', c);
            if (s.length > 1) { problemas.push(`Código ${c.codigo} (${it.nome}) ligado a mais de um kit (${s.join(', ')})`); encontrado = true; break; }
            if (s.length === 1) {
                const filhos = (await consulta.itens(s[0])).filter((f) => f.produto > 0 && f.quantidade > 0);
                if (!filhos.length) problemas.push(`Kit ${s[0]} (${it.nome}) sem produtos cadastrados`);
                else {
                    const pesos = filhos.map((f) => (f.valor_total || f.valor_unitario * f.quantidade) || 0);
                    const semValor = pesos.every((x) => !x);
                    const base = semValor ? filhos.map(() => 1) : pesos;
                    const valores = conversao.ratear(r2(it.unitario * it.quantidade), base);
                    const descontos = conversao.ratear(it.desconto, base);
                    filhos.forEach((f, k) => {
                        const qtd = f.quantidade * it.quantidade;
                        linhas.push({
                            produto: f.produto, quantidade: qtd, unitario: qtd ? Math.round((valores[k] / qtd) * 1e7) / 1e7 : 0,
                            desconto: Math.min(descontos[k], valores[k]), padronizado: s[0], nome: f.produto_nome,
                        });
                    });
                }
                encontrado = true;
                break;
            }
        }
        if (!encontrado && marcados.has(Number(it.partner_id))) {
            linhas.push({ produto: Number(it.partner_id), quantidade: it.quantidade, unitario: it.unitario, desconto: it.desconto, padronizado: 0, nome: it.nome });
            encontrado = true;
        }
        if (!encontrado) {
            const cod = it.partner_id || it.sku_id || it.produto_id;
            problemas.push(`Produto não encontrado: SKU ${cod} (${it.nome}). Ligue o código ao produto em Produtos > Mais ações > AnyMarket`);
        }
    }
    return { linhas, problemas };
}

/** Intermediador (decisão 7): fornecedor_marketplaces_ids com MARKETPLACE = 'ANYMARKET', por marketPlace, marketPlaceId e accountName. */
async function intermediadorDoPedido(pedido) {
    const candidatos = conversao.candidatosIntermediador(pedido);
    if (!candidatos.length) return null;
    const linhas = await consultar(`SELECT m.FORNECEDOR_ID AS fornecedor, UPPER(TRIM(m.MARKETPLACE_ID)) AS codigo FROM ${B('publico')}.fornecedor_marketplaces_ids m
        JOIN ${B('publico')}.cad_forn f ON f.CODIGO = m.FORNECEDOR_ID
        WHERE UPPER(TRIM(m.MARKETPLACE)) = 'ANYMARKET' AND UPPER(TRIM(m.MARKETPLACE_ID)) IN (:codigos) ORDER BY m.ID`,
    { codigos: candidatos.map((c) => c.toUpperCase()) });
    for (const c of candidatos) {
        const l = linhas.find((x) => x.codigo === c.toUpperCase());
        if (l) return Number(l.fornecedor);
    }
    return null;
}

/** Transportadora: por UF (fornecedor_anymarket_estados, com a opção), pelo código do envio (transportadora_anymarket) ou a padrão. */
async function transportadoraDoPedido(conf, pedido) {
    const uf = (conversao.endereco(pedido.shipping) || {}).estado || '';
    if (conf.transportadoraPorEstado && uf) {
        const [t] = await consultar(`SELECT e.FORNECEDOR_ID AS codigo FROM ${B('publico')}.fornecedor_anymarket_estados e
            JOIN ${B('publico')}.cad_forn f ON f.CODIGO = e.FORNECEDOR_ID WHERE UPPER(TRIM(e.ESTADO)) = :uf ORDER BY e.ID LIMIT 1`, { uf });
        if (t) return { codigo: Number(t.codigo) };
    }
    const codigos = conversao.codigosTransportadora(pedido);
    if (codigos.length) {
        const linhas = await consultar(`SELECT t.FORNECEDOR_ID AS codigo, UPPER(TRIM(t.ANYMARKET_ID)) AS anymarket FROM ${B('publico')}.transportadora_anymarket t
            JOIN ${B('publico')}.cad_forn f ON f.CODIGO = t.FORNECEDOR_ID WHERE UPPER(TRIM(t.ANYMARKET_ID)) IN (:codigos) ORDER BY t.ID`,
        { codigos: codigos.map((c) => c.toUpperCase()) });
        for (const c of codigos) {
            const l = linhas.find((x) => x.anymarket === c.toUpperCase());
            if (l) return { codigo: Number(l.codigo) };
        }
    }
    if (conf.transportadoraPadrao) return { codigo: Number(conf.transportadoraPadrao), aviso: codigos.length ? `Transportadora ${codigos[0]} sem cadastro: entrou a transportadora padrão` : null };
    return { codigo: 0, aviso: codigos.length ? `Transportadora ${codigos[0]} sem cadastro (Fornecedores > AnyMarket)` : null };
}

async function setorDoPedido(conf) {
    if (conf.setorPedido) return conf.setorPedido;
    return conf.setores[0] || 0;
}

async function diasPrimeiraParcela(formaId) {
    if (!Number(formaId)) return 0;
    const [f] = await consultar(`SELECT IFNULL(DIAS_ENTRADA, 0) AS dias FROM ${B('publico')}.cad_fpgt WHERE CODIGO = :id`, { id: Number(formaId) }).catch(() => []);
    return f ? Number(f.dias) || 0 : 0;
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
 * do cadastro estiver vazio, e então todo junto) — o desktop sobrescrevia. Novo: cadastrado pelo serviço de clientes.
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
                descricao: `${atual.apelido || atual.nome}: dados vazios preenchidos pelo pedido da AnyMarket`,
            });
        }
        return { codigo: Number(atual.codigo), criado: false };
    }
    const Cliente = require('../../../models/geral/cliente');
    const regras = await require('../../../utils/parametros_cliente').regras().catch(() => ({}));
    const novo = {
        tipo: dados.tipo, nome: dados.nome, apelido: dados.apelido, doc: dados.doc, rg: dados.tipo === 'J' ? (dados.inscricao || 'ISENTO') : '', email: dados.email,
        telefone: dados.telefone, celular: dados.celular, endereco: dados.endereco, numero: dados.numero, complemento: dados.complemento, bairro: dados.bairro,
        cidade: dados.cidade, estado: dados.estado, cep: dados.cep, codigo_ibge: await codigoIbge(dados.cidade, dados.estado), pais: '1058', ativo: 'S',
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
        descricao: `${dados.apelido || dados.nome}: cadastrado pelo pedido da AnyMarket`,
    });
    return { codigo, criado: true };
}

// ------------------------------------------------------------------------------------------------- montagem e gravação

function ajustarParcelas(parcelas, total) {
    if (!parcelas.length) return parcelas;
    const q = parcelas.length;
    const cada = Math.floor((total / q) * 100) / 100;
    return parcelas.map((p, i) => ({ ...p, valor: i === 0 ? r2(total - cada * (q - 1)) : cada }));
}

/** Tudo o que o pedido precisa antes de gravar (não grava nada). Pendência que impede → Pendencia; as demais → avisos. */
async function montar(conf, pedido, situacao) {
    const problemas = [];
    const avisos = [];
    const full = conversao.ehFull(pedido);
    const doc = conversao.documentoDoPedido(pedido, conf);
    if (!doc.documento) problemas.push(doc.invalido ? `CPF/CNPJ inválido no pedido da AnyMarket (${doc.invalido})` : 'Pedido sem CPF/CNPJ do cliente');
    const entrega = conversao.endereco(pedido.shipping) || {};
    if (!full && (!entrega.endereco || !entrega.cep)) problemas.push('Pedido sem endereço de entrega (endereço e CEP)');
    const itens = conversao.itens(pedido);
    if (!itens.length) problemas.push('Pedido sem produtos');
    const { linhas, problemas: pItens } = await produtosDosItens(conf, itens);
    problemas.push(...pItens);
    const intermediador = await intermediadorDoPedido(pedido);
    if (!intermediador) {
        problemas.push(`${PENDENCIA_INTERMEDIADOR}: ligue o marketplace ${conversao.candidatosIntermediador(pedido)[0] || ''} a um fornecedor em Fornecedores > Marketplaces (AnyMarket)`.replace(/ {2,}/g, ' '));
    }
    const mp = conversao.marketplace(pedido);
    const tipo = conversao.tipoAnuncio(pedido);
    const ligado = conversao.escolherVendedor(conf.vendedores, mp, tipo);
    let vendedor = ligado ? ligado.vendedor : 0;
    if (!vendedor && conf.vendedorPadrao) {
        vendedor = conf.vendedorPadrao;
        avisos.push(`Marketplace ${pedido.marketPlace || '?'}${tipo !== 'TODOS' ? ` (${tipo === 'MERCADOLIVRE_PREMIUM' ? 'Premium' : 'Clássico'})` : ''} sem vendedor ligado: entrou o vendedor padrão`);
    }
    if (!vendedor) problemas.push('Sem vendedor: ligue o marketplace a um vendedor ou configure o vendedor padrão na integração');
    const setor = await setorDoPedido(conf);
    if (!setor) problemas.push('Sem setor de estoque: configure o setor dos pedidos ou os setores de estoque na integração');
    const transacao = await require('../../fiscal/tributacao/transacao_venda').codigoDoParametro(conf.empresaId);
    if (situacao === 'AI' && !transacao) problemas.push('Pedido pago sem transação de venda: preencha a transação padrão em Empresas > Parâmetros da empresa > Vendas');
    if (!conf.tipoRecebimentoPadrao) problemas.push('Sem tipo de recebimento: configure o tipo de recebimento dos pedidos na integração');
    if (problemas.length) throw new Pendencia(problemas);

    const produtos = linhas.map((l, i) => ({
        sequencia: i + 1, produto: l.produto, quantidade: l.quantidade, unitario: l.unitario, desconto: r2(l.desconto), bruto: r2(l.quantidade * l.unitario),
        impostos: {}, padronizado: l.padronizado,
        extras: {
            ...(full ? { ORDEM_COMPRA: texto(pedido.marketPlaceNumber).slice(0, 30) } : {}),
            ...(conf.separarProdutos || full ? { QTDE_SEPARADA: l.quantidade } : {}),
        },
    }));
    const bloqueados = await require('../../precos').bloqueio.conferir(produtos.map((p) => p.produto));
    if (bloqueados.length) throw new Pendencia(bloqueados);

    const t = conversao.totais(pedido, { preencherFrete: ligado ? ligado.preencherFrete : true });
    const transp = await transportadoraDoPedido(conf, pedido);
    if (transp.aviso) avisos.push(transp.aviso);
    // Full que a integração fatura sozinha (etapa 3) não leva o aviso "faturar manualmente"
    if (full && !faturamento.aplicavel(conf, pedido)) avisos.push(AVISO_FULL);
    const v = vendas();
    const criado = conversao.dataBrasilia(pedido.createdAt) || horaLocal();
    const previsao = conversao.previsaoEntrega(pedido);
    const cab = {
        FILIAL: conf.empresaId, VENDEDOR: vendedor, SETOR: setor, TABELA_PRECO_ID: conf.tabelaPrecoPedido || 0, TIPO_PEDIDO: conf.tipoPedido || 0,
        TRANSPORTADORA: transp.codigo, FRETE: 'C', VALOR_FRETE: t.frete, VALOR_FRETE_API: t.frete_vendedor, OUTRAS_DESPESAS: t.outras_despesas,
        ID_INTERNA: String(pedido.id).slice(0, 30), COD_EXTERNO: Number(String(pedido.id).replace(/\D/g, '')) || 0,
        PEDIDO_PARCEIRO_PRECODE: texto(pedido.marketPlaceNumber).slice(0, 50), ANYMARKET: 'S', MARKETPLACE: 'S', INDICADOR_PRESENCA: 2,
        MARKETPLACE_INTERMEDIADOR_ID: intermediador, INTEGRAR_XML: pedido.metadata && (pedido.metadata.needInvoiceXML === true || pedido.metadata.needInvoiceXML === 'true') ? 'S' : 'N',
        MERCADOLIVRE_FULFILLMENT: full && conversao.ehMercadoLivre(mp) ? 'S' : 'N', MAGALU_FULFILLMENT: full && conversao.ehMagalu(mp) ? 'S' : 'N',
        DATA_ATUALIZACAO_INTEGRACAO: conversao.dataBrasilia(pedido.paymentDate) || criado,
        ...(previsao ? { PREVISAO_ENTREGA: previsao } : {}),
        ...(conf.separarProdutos || full ? { SIT_SEPAR: 'I' } : {}),
        OBSERVACOES: v.paraLatin1(conversao.observacao(pedido, { freteFora: t.frete_fora })).slice(0, 60000),
        ENDERECO_CLI: entrega.endereco || '', NUMERO_CLI: entrega.numero || '', COMPLEMENTO_CLI: entrega.complemento || '', BAIRRO_CLI: entrega.bairro || '',
        CIDADE_CLI: entrega.cidade || '', ESTADO_CLI: entrega.estado || '', CEP_CLI: entrega.cep || '',
        CODIGO_IBGE_CLI: await codigoIbge(entrega.cidade, entrega.estado), NOME_CLIENTE_ENTREGA: (entrega.nome || '').slice(0, 100),
    };
    for (const k of ['ENDERECO_CLI', 'NUMERO_CLI', 'COMPLEMENTO_CLI', 'BAIRRO_CLI', 'CIDADE_CLI', 'NOME_CLIENTE_ENTREGA']) if (cab[k]) cab[k] = v.paraLatin1(cab[k]);
    const todas = !!(ligado && ligado.gerarParcela === 'TODAS');
    const parcelas = conversao.parcelas(pedido, t.total, { todas, hoje: horaLocal().slice(0, 10), diasPrimeira: await diasPrimeiraParcela(conf.formaPagamentoPadrao) })
        .map((p) => ({ ...p, tipo_receb: conf.tipoRecebimentoPadrao }));
    // Como o desktop: uma parcela usa a forma de pagamento padrão; várias, forma "personalizada" (0)
    cab.FORMA_PAGAMENTO = parcelas.length === 1 ? (conf.formaPagamentoPadrao || 0) : 0;
    const dataCadastro = conf.dataPedido === 'DATA_ANYMARKET' ? criado : null;
    return { situacao, cab, produtos, parcelas, avisos, transacao, totais: t, dataCadastro, dadosCli: conversao.dadosCliente(pedido, doc.documento, conf) };
}

async function gravarNovo(conf, pedido, registro, m, ctx) {
    const g = gravacao();
    const v = vendas();
    const cliente = await resolverCliente(m.dadosCli, ctx.req);
    m.cab.CLIENTE = cliente.codigo;
    const agora = v.agora();
    const quando = m.dataCadastro ? { data: m.dataCadastro.slice(0, 10), hora: m.dataCadastro.slice(11, 19) } : agora;
    await require('../../../controllers/vendas/pedido_venda_parametros').preencherPadroes({}, { cab: m.cab, parcelas: m.parcelas, os: false, dataCadastro: quando.data, paraLatin1: v.paraLatin1 });
    const erros = [];
    g.ratearDesconto(m.produtos, r2(m.totais.desconto));
    await g.validarCodigos(m.cab, m.produtos, [], m.parcelas, erros, true);
    if (erros.length) throw new Pendencia(erros);
    const avisos = [...m.avisos];
    const usuario = await usuarioDaGravacao(ctx, m.cab.VENDEDOR);

    const codigo = await db().transaction(async (t) => {
        const atual = await registroDo(conf.empresaId, pedido.id, t, true);
        if (atual && Number(atual.PEDIDO_ID)) return -Number(atual.PEDIDO_ID);
        const imp = await g.calcularImpostos(null, {
            efetivo: m.cab, produtos: m.produtos, servicos: [], transaction: t,
            fiscal: { transacao: m.transacao, presenca: { nfe: 2, indice: 2 }, consumidor: null },
        });
        const totais = { ...g.totais(m.produtos, []), TOTAL_GERAL: r2(imp.totalGeral) };
        let parcelas = m.parcelas;
        const soma = r2(parcelas.reduce((s, p) => s + p.valor, 0));
        if (Math.abs(soma - totais.TOTAL_GERAL) > 0.05) {
            avisos.push(`Total no MaestriaTech (${totais.TOTAL_GERAL.toFixed(2).replace('.', ',')}) diferente do total da AnyMarket (${soma.toFixed(2).replace('.', ',')}): confira os impostos e as parcelas`);
            parcelas = ajustarParcelas(parcelas, totais.TOTAL_GERAL);
        }
        const aprovado = m.situacao === 'AI';
        const id = await g.inserir('cad_orca', {
            TIPO: '1', SITUACAO: m.situacao, DATA_CADASTRO: quando.data, HORA_CADASTRO: quando.hora,
            ...(aprovado ? { DATA_PEDIDO: agora.data, HORA_PEDIDO: agora.hora, DATA_APROV: agora.data, HORA_APROV: agora.hora } : {}),
            LIG_ID_USUARIO: usuario, TABELA: 'P', STATUS: 0, QTDE_PARCELAS: parcelas.length, OBSERVACOES2: '',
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
            PEDIDO_ID: id, SITUACAO: 'IMPORTADO', PENDENCIA: null, AVISOS: textoPendencia(avisos) ? textoPendencia(avisos).slice(0, 500) : null,
            MENSAGEM: avisos.join('\n') || null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null, STATUS_ANYMARKET: texto(pedido.status).slice(0, 30) || null,
        }, t);
        return id;
    });
    if (codigo < 0) return { resultado: 'sem_mudanca', pedido_id: -codigo };

    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (versao && versao.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(versao.versao).slice(0, 40) });
    const resumoLog = await gravacao().resumoParaLog(codigo).catch(() => null);
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: m.situacao === 'AI' ? 'Pedido de venda' : 'Orçamento de venda', registroId: codigo, acao: 'I', depois: resumoLog,
        descricao: `nº ${codigo} incluído pela integração AnyMarket (pedido ${pedido.id}, ${pedido.marketPlace || 'marketplace'} ${pedido.marketPlaceNumber || ''})${cliente.criado ? '; cliente cadastrado' : ''}`.replace(/ \)/, ')'),
    });
    if (conf.estoqueAoImportar) {
        await require('./estoque').enfileirarProdutos(conf, m.produtos.map((p) => p.produto)).catch((e) => console.error('[anymarket] estoque ao importar:', e.message));
    }
    return { resultado: 'importado', pedido_id: codigo, situacao: m.situacao, cliente_criado: cliente.criado, aviso: textoPendencia(avisos) };
}

/** Pedido que o desktop já tinha importado (antes de a empresa passar para a web): só liga a linha a ele. */
async function adotarDoDesktop(conf, pedido, registro) {
    const [o] = await consultar(`SELECT CODIGO AS codigo FROM ${B('principal')}.cad_orca
        WHERE ANYMARKET = 'S' AND FILIAL = :empresa AND TRIM(ID_INTERNA) = :id ORDER BY CODIGO DESC LIMIT 1`,
    { empresa: conf.empresaId, id: String(pedido.id) });
    if (!o) return null;
    const versao = await require('../../vendas/pedido_versao').calcular(Number(o.codigo)).catch(() => null);
    const v = versao && versao.versao ? String(versao.versao).slice(0, 40) : null;
    await marcar(registro.ID, {
        PEDIDO_ID: Number(o.codigo), SITUACAO: 'IMPORTADO', PENDENCIA: null, MENSAGEM: 'Pedido já importado pelo MaestriaTech desktop', TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
        VERSAO_PEDIDO: v,
    });
    return { ...registro, PEDIDO_ID: Number(o.codigo), SITUACAO: 'IMPORTADO', VERSAO_PEDIDO: v, adotado: true };
}

/** Orçamento (EA) importado e pago na AnyMarket: vira pedido aprovado, se não foi alterado no SAX. */
async function aprovarNoSax(conf, pedido, registro, ctx) {
    const v = vendas();
    const codigo = Number(registro.PEDIDO_ID);
    const r = await v.registroParaAcao(codigo);
    if (!r) return marcarAviso(registro, pedido, `Pago na AnyMarket, mas o orçamento ${codigo} não existe mais no MaestriaTech`);
    if (r.situacao !== 'EA' || conf.pagosComo === 'ORCAMENTO') return marcarImportado(registro, pedido);
    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    const alterado = !versao || !registro.VERSAO_PEDIDO || versao.versao !== registro.VERSAO_PEDIDO;
    if (alterado) return marcarAviso(registro, pedido, `Pago na AnyMarket, mas o orçamento ${codigo} foi alterado no MaestriaTech depois da importação: aprove-o pela tela de Orçamentos`);
    const transacao = await require('../../fiscal/tributacao/transacao_venda').codigoDoParametro(conf.empresaId);
    const quando = v.agora();
    const ok = await db().transaction(async (t) => {
        const atual = await v.registroParaAcao(codigo, t);
        if (!atual || atual.situacao !== 'EA') return false;
        await v.executar(`UPDATE ${B('principal')}.cad_orca SET SITUACAO = 'AI', DATA_PEDIDO = :data, HORA_PEDIDO = :hora, DATA_APROV = :data, HORA_APROV = :hora,
                TRANSACAO = IF(IFNULL(TRANSACAO, 0) = 0, :transacao, TRANSACAO), DATA_ATUALIZACAO_INTEGRACAO = NOW()
            WHERE CODIGO = :codigo AND SITUACAO = 'EA'`, { data: quando.data, hora: quando.hora, codigo, transacao: transacao || 0 }, t);
        await marcar(registro.ID, { SITUACAO: 'IMPORTADO', PENDENCIA: null, STATUS_ANYMARKET: texto(pedido.status).slice(0, 30) || null }, t);
        return true;
    });
    if (!ok) return marcarImportado(registro, pedido);
    const nova = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (nova && nova.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(nova.versao).slice(0, 40) });
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: 'Pedido de venda', registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES.EA, data_pedido: '' }, depois: { situacao: v.SITUACOES.AI, data_pedido: v.dataBr(quando.data) },
        descricao: `nº ${codigo} aprovado pela integração AnyMarket: pedido ${pedido.id} pago`,
    });
    return { resultado: 'aprovado', pedido_id: codigo };
}

/**
 * Cancelado na AnyMarket: cancela no SAX o que não foi faturado nem separado. Orçamento (EA) com "Sincronizar
 * cancelados"; pedido aprovado (AI/AP) só com "Cancelar pedidos aprovados" (CANCELAR_PEDIDOS), como no desktop.
 */
async function cancelarNoSax(conf, pedido, registro, ctx) {
    const v = vendas();
    const codigo = Number(registro.PEDIDO_ID);
    const quando = v.agora();
    const r = await db().transaction(async (t) => {
        const atual = await v.registroParaAcao(codigo, t);
        if (!atual) return { aviso: `Cancelado na AnyMarket, mas o pedido ${codigo} não existe mais no MaestriaTech` };
        if (['CA', 'RE'].includes(atual.situacao)) return { ja: true };
        const orcamento = atual.situacao === 'EA';
        if (orcamento && !conf.cancelarNoSax) return { aviso: `Cancelado na AnyMarket: cancele o orçamento ${codigo} no MaestriaTech (a opção "Sincronizar cancelados" está desligada)` };
        if (!orcamento && !conf.cancelarAprovados) return { aviso: `Cancelado na AnyMarket: cancele o pedido ${codigo} no MaestriaTech (a opção "Cancelar pedidos aprovados" está desligada)` };
        if (!['EA', 'AI', 'AP'].includes(atual.situacao) || Number(atual.faturado) > 0) {
            return { aviso: `Cancelado na AnyMarket, mas o pedido ${codigo} já foi faturado no MaestriaTech: cancele ou devolva a nota fiscal e cancele o pedido` };
        }
        // Separação feita pela própria importação ("Separar produtos automaticamente" ou Full) não impede o cancelamento
        const separacaoAutomatica = conf.separarProdutos || conversao.ehFull(pedido);
        if (!separacaoAutomatica && ((atual.separacao && atual.separacao !== 'N') || Number(atual.separado) > 0)) {
            return { aviso: `Cancelado na AnyMarket, mas o pedido ${codigo} já teve produtos separados no MaestriaTech: estorne a separação e cancele o pedido` };
        }
        await v.executar(`UPDATE ${B('principal')}.cad_orca SET SITUACAO = 'CA', DATA_CANCELAMENTO = :data WHERE CODIGO = :codigo AND SITUACAO IN ('EA', 'AI', 'AP')`,
            { data: quando.data, codigo }, t);
        await v.gravarObservacao(codigo, await usuarioDaGravacao(ctx), `Motivo do cancelamento : pedido ${pedido.id} cancelado na AnyMarket`, quando, t);
        // O SAX não devolve o cancelamento para a AnyMarket (ele veio de lá)
        await marcar(registro.ID, { SITUACAO: 'CANCELADO', PENDENCIA: null, RETORNO_STATUS: 'CANCELED', STATUS_ANYMARKET: 'CANCELED' }, t);
        return { cancelado: true, antes: atual };
    });
    if (r.aviso) return marcarAviso(registro, pedido, r.aviso);
    if (r.ja) {
        await marcar(registro.ID, { SITUACAO: 'CANCELADO', STATUS_ANYMARKET: 'CANCELED' });
        return { resultado: 'sem_mudanca', pedido_id: codigo };
    }
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: v.entidade(r.antes), registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES[r.antes.situacao], motivo: '' },
        depois: { situacao: v.SITUACOES.CA, data_cancelamento: v.dataBr(quando.data), motivo: `Pedido ${pedido.id} cancelado na AnyMarket` },
        descricao: `nº ${codigo} cancelado pela integração AnyMarket (cancelado no marketplace)`,
    });
    return { resultado: 'cancelado', pedido_id: codigo };
}

async function marcarAviso(registro, pedido, aviso) {
    await marcar(registro.ID, { SITUACAO: 'IMPORTADO', PENDENCIA: textoPendencia([aviso]), MENSAGEM: aviso, STATUS_ANYMARKET: texto(pedido.status).slice(0, 30) || null });
    return { resultado: 'pendencia', pedido_id: Number(registro.PEDIDO_ID), pendencia: aviso };
}
async function marcarImportado(registro, pedido) {
    await marcar(registro.ID, { SITUACAO: 'IMPORTADO', STATUS_ANYMARKET: texto(pedido.status).slice(0, 30) || null });
    return { resultado: 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) };
}

/**
 * Faturamento do Full depois de gravar o pedido (etapa 3, services/integracao/anymarket/faturamento.js). A falha não desfaz o
 * pedido: vira a pendência "Faturamento do Full" na linha; o que deu certo fica na mensagem.
 */
async function faturarDepois(conf, pedido, registro, r, ctx) {
    const reg = { ID: registro.ID, PEDIDO_ID: Number(r.pedido_id) || Number(registro.PEDIDO_ID) };
    let f;
    try {
        f = await faturamento.faturarFull(conf, reg, pedido, { req: ctx.req, http: ctx.http, completar: !!ctx.completar, faturar: ctx.faturar, criarNotificacao: ctx.criarNotificacao });
    } catch (erro) {
        console.error(`[anymarket] faturamento do Full do pedido ${pedido.id}:`, erro && erro.message);
        f = { resultado: 'erro', pendencias: [`${faturamento.PREFIXO_PENDENCIA}: ${erro.message}`] };
    }
    if (f.resultado === 'nao_aplicavel') return r;
    const pendencia = textoPendencia(f.pendencias);
    const atual = await registroDo(conf.empresaId, pedido.id);
    const avisosAntes = String((atual && atual.AVISOS) || '').split(' · ').filter((a) => a && !a.startsWith(faturamento.PREFIXO_PENDENCIA) && a !== AVISO_FULL);
    await marcar(reg.ID, {
        PENDENCIA: pendencia,
        AVISOS: textoPendencia(avisosAntes) ? textoPendencia(avisosAntes).slice(0, 500) : null,
        MENSAGEM: [...f.pendencias, f.descricao ? `${faturamento.PREFIXO_PENDENCIA}: ${f.descricao}` : ''].filter(Boolean).join('\n').slice(0, 5000) || null,
    });
    const fat = { resultado: f.resultado, nota: f.nota || null, numero: f.numero || null, descricao: f.descricao || null };
    // Pedido importado agora com falha no faturamento continua contado como importado (com pendência)
    if (pendencia && r.resultado === 'importado') return { ...r, faturamento: fat, aviso: pendencia };
    return { ...r, faturamento: fat, ...(pendencia ? { resultado: 'pendencia', pendencia } : {}) };
}

/**
 * Um pedido da AnyMarket (JSON completo do GET /v2/orders/{id}). ctx: { req, forcar, feedToken, http, faturarAgora }.
 * Devolve { resultado: importado | aprovado | cancelado | pendencia | erro | sem_mudanca | ignorado | descartado, ... }.
 * Um de cada vez por pedido (etapa 4): a notificação e a leitura do feed do mesmo pedido não rodam juntas.
 */
async function processarPedido(conf, pedido, ctx = {}) {
    const chave = `${prefixo()}:${conf.empresaId}:${Number(pedido && pedido.id)}`;
    const anterior = travasPedido.get(chave) || Promise.resolve();
    let liberar;
    const minha = anterior.then(() => new Promise((ok) => { liberar = ok; }));
    travasPedido.set(chave, minha);
    await anterior;
    try {
        return await processarPedidoSemTrava(conf, pedido, ctx);
    } finally {
        if (liberar) liberar();
        if (travasPedido.get(chave) === minha) travasPedido.delete(chave);
    }
}

async function processarPedidoSemTrava(conf, pedido, ctx = {}) {
    const anterior = await registroDo(conf.empresaId, pedido.id);
    let registro = await registrarLeitura(conf, pedido, ctx.feedToken);
    const status = texto(pedido.status).toUpperCase();
    const mesmoStatus = anterior && anterior.STATUS_ANYMARKET === texto(pedido.status);
    if (!ctx.forcar && anterior && ['IMPORTADO', 'CANCELADO', 'DESCARTADO'].includes(anterior.SITUACAO) && mesmoStatus) {
        return { resultado: anterior.SITUACAO === 'DESCARTADO' ? 'ignorado' : 'sem_mudanca', pedido_id: Number(anterior.PEDIDO_ID) || null };
    }
    if (!ctx.forcar && anterior && anterior.SITUACAO === 'DESCARTADO') return { resultado: 'ignorado' };
    if (!ctx.forcar && anterior && anterior.SITUACAO === 'COM_ERRO' && mesmoStatus && anterior.PODE_TENTAR !== 'S') {
        return { resultado: 'aguardando_tentativa', pedido_id: null, esgotado: Number(anterior.TENTATIVAS) >= MAX_TENTATIVAS };
    }
    try {
        if (!Number(registro.PEDIDO_ID)) registro = (await adotarDoDesktop(conf, pedido, registro)) || registro;
        if (Number(registro.PEDIDO_ID)) {
            if (status === conversao.STATUS.CANCELADO) return await cancelarNoSax(conf, pedido, registro, ctx);
            if (status === conversao.STATUS.PAGO) return await aprovarNoSax(conf, pedido, registro, ctx);
            // "Faturar agora" / "Reprocessar" de um Full já importado (decisão 10 da etapa 3): fatura ou completa a nota
            if (ctx.faturarAgora && faturamento.aplicavel(conf, pedido)) {
                await marcarImportado(registro, pedido);
                return await faturarDepois(conf, pedido, registro, { resultado: 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) }, { ...ctx, completar: true });
            }
            return await marcarImportado(registro, pedido);
        }
        if (status === conversao.STATUS.CANCELADO) {
            await marcar(registro.ID, { SITUACAO: 'CANCELADO', PENDENCIA: null, PROXIMA_TENTATIVA: null, MENSAGEM: 'Cancelado na AnyMarket antes de entrar no MaestriaTech', STATUS_ANYMARKET: 'CANCELED' });
            return { resultado: 'cancelado', pedido_id: null };
        }
        if (conversao.ehFull(pedido) && conf.removerFullSemEndereco && !texto(pedido.shipping && (pedido.shipping.street || pedido.shipping.address))) {
            await marcar(registro.ID, { SITUACAO: 'DESCARTADO', PENDENCIA: null, PROXIMA_TENTATIVA: null, MENSAGEM: 'Pedido Full sem endereço de entrega: removido da fila (opção da integração)', STATUS_ANYMARKET: texto(pedido.status).slice(0, 30) });
            return { resultado: 'descartado', pedido_id: null };
        }
        const situacao = conversao.situacaoSax(pedido, conf);
        if (!situacao) {
            await marcar(registro.ID, {
                SITUACAO: 'AGUARDANDO', PENDENCIA: null, PROXIMA_TENTATIVA: null, STATUS_ANYMARKET: texto(pedido.status).slice(0, 30) || null,
                MENSAGEM: `Situação na AnyMarket "${conversao.NOMES_STATUS[status] || status || 'sem situação'}" não é importada pela configuração da integração`,
            });
            return { resultado: 'ignorado' };
        }
        const m = await montar(conf, pedido, situacao);
        const gravado = await gravarNovo(conf, pedido, registro, m, ctx);
        if (gravado.resultado === 'importado' && faturamento.aplicavel(conf, pedido)) return await faturarDepois(conf, pedido, registro, gravado, ctx);
        return gravado;
    } catch (erro) {
        if (!(erro instanceof Pendencia)) console.error(`[anymarket] pedido ${pedido.id}:`, erro && erro.message);
        registro = (await registroDo(conf.empresaId, pedido.id)) || registro;
        if (Number(registro.PEDIDO_ID)) return marcarAviso(registro, pedido, erro instanceof Pendencia ? erro.message : `Erro: ${erro.message}`);
        return registrarErro(registro, pedido, erro);
    }
}

// ------------------------------------------------------------------------------------------------- feed e importação

/** Notificação de um pedido que a AnyMarket não tem (404): a linha que só tinha a notificação é descartada. */
async function descartarNaoEncontrado(conf, anymarketId) {
    await executar(`UPDATE ${B('principal')}.pedido_anymarket SET SITUACAO = 'DESCARTADO', MENSAGEM = 'Pedido não encontrado na AnyMarket (notificação sem pedido)',
            DATA_ATUALIZACAO = NOW() WHERE EMPRESA_ID = :empresa AND ANYMARKET_ID = :id AND STATUS_ANYMARKET IS NULL AND PEDIDO_ID IS NULL`,
    { empresa: conf.empresaId, id: Number(anymarketId) });
}

/** Confirma o pedido no feed (PUT /v2/orders/feeds/{id} com { token }) e apaga o token guardado. */
async function confirmarFeed(conf, cliente, anymarketId, token) {
    if (!conf.confirmarFeed || !token) return false;
    await cliente.chamar('PUT', `orders/feeds/${encodeURIComponent(anymarketId)}`, { corpo: { token: String(token) } });
    await executar(`UPDATE ${B('principal')}.pedido_anymarket SET FEED_TOKEN = NULL, FEED_CONFIRMADO = NOW() WHERE EMPRESA_ID = :empresa AND ANYMARKET_ID = :id`,
        { empresa: conf.empresaId, id: Number(anymarketId) });
    return true;
}

/** O pedido pode sair do feed? Sim, quando foi gravado (ou não precisa ser) ou quando as tentativas acabaram. */
const podeConfirmar = (r) => !['erro', 'aguardando_tentativa'].includes(r.resultado) || r.esgotado;

function novoResumo() {
    return { lidos: 0, importados: 0, aprovados: 0, cancelados: 0, com_pendencia: 0, com_erro: 0, sem_mudanca: 0, ignorados: 0, confirmados: 0, faturados_full: 0, mensagens: [] };
}
function contar(resumo, r, id) {
    resumo.lidos += 1;
    const chave = {
        importado: 'importados', aprovado: 'aprovados', cancelado: 'cancelados', pendencia: 'com_pendencia', erro: 'com_erro', sem_mudanca: 'sem_mudanca',
        ignorado: 'ignorados', descartado: 'ignorados', aguardando_tentativa: 'com_erro',
    }[r.resultado];
    if (chave) resumo[chave] += 1;
    if (r.resultado === 'importado' && r.aviso) resumo.com_pendencia += 1;
    if (r.faturamento && r.faturamento.resultado === 'faturado') resumo.faturados_full += 1;
    if ((r.resultado === 'erro' || r.resultado === 'pendencia') && resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${id}: ${r.pendencia}`);
}

/** Lê o feed e importa os pedidos (rotina ou "Sincronizar pedidos"). opcoes: { req, http (testes) }. */
async function importar(conf, { req = null, http = null } = {}) {
    if (!conf || !conf.ativo) throw new ErroImportacao('A integração AnyMarket desta empresa está desligada.');
    if (conf.processadoPor !== 'WEB') throw new ErroImportacao('Os pedidos desta empresa são importados pelo MaestriaTech desktop. Para importar pelo MaestriaTech, escolha "MaestriaTech" em "Quem processa" na tela da integração.');
    if (!conf.importarPagos && !conf.importarPendentes && !conf.importarFulfillment) {
        throw new ErroImportacao('Nenhum tipo de pedido está marcado para importar (pedidos, orçamentos ou Full) na tela da integração.');
    }
    const chave = `${prefixo()}:${conf.empresaId}`;
    if (emAndamento.has(chave)) throw new ErroImportacao('A importação de pedidos desta empresa já está em andamento. Aguarde alguns instantes.');
    emAndamento.add(chave);
    const resumo = novoResumo();
    try {
        const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'pedidos' });
        const ctx = { req, http: cliente };
        const vistos = new Set();
        for (let lote = 0; lote < MAX_LOTES_FEED; lote += 1) {
            const feed = await cliente.chamar('GET', 'orders/feeds', { query: { limit: LIMITE_FEED } });
            const itens = (Array.isArray(feed) ? feed : []).filter((f) => f && Number(f.id) && !vistos.has(Number(f.id)));
            if (!itens.length) break;
            let confirmouAlgum = false;
            for (const f of itens) {
                vistos.add(Number(f.id));
                let pedido;
                try {
                    pedido = await cliente.chamar('GET', `orders/${Number(f.id)}`);
                } catch (erro) {
                    resumo.lidos += 1; resumo.com_erro += 1;
                    if (resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${f.id}: ${erro.message}`);
                    continue;
                }
                if (!pedido || !Number(pedido.id)) continue;
                const r = await processarPedido(conf, pedido, { ...ctx, feedToken: f.token });
                contar(resumo, r, f.id);
                if (podeConfirmar(r)) {
                    try {
                        if (await confirmarFeed(conf, cliente, f.id, f.token)) { resumo.confirmados += 1; confirmouAlgum = true; }
                    } catch (erro) {
                        if (resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${f.id}: não foi possível confirmar no feed (${erro.message})`);
                    }
                }
            }
            // Feed sem confirmação (opção desligada ou só pedidos com erro): a próxima leitura traria os mesmos
            if (!confirmouAlgum || itens.length < LIMITE_FEED) break;
        }
        // Novas tentativas dos pedidos com erro cuja espera venceu e notificações (etapa 4) que não chegaram a ler o
        // pedido (linha "Aguardando" sem status da AnyMarket há mais de 2 minutos: a API caiu ou a leitura falhou)
        const repetir = await consultar(`SELECT ANYMARKET_ID AS id, FEED_TOKEN AS token FROM ${B('principal')}.pedido_anymarket
            WHERE EMPRESA_ID = :empresa AND ((SITUACAO = 'COM_ERRO' AND TENTATIVAS < :max AND PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW())
                OR (SITUACAO = 'AGUARDANDO' AND STATUS_ANYMARKET IS NULL AND DATA_ATUALIZACAO < NOW() - INTERVAL 2 MINUTE))
            ORDER BY PROXIMA_TENTATIVA LIMIT 50`, { empresa: conf.empresaId, max: MAX_TENTATIVAS });
        for (const { id, token } of repetir) {
            if (vistos.has(Number(id))) continue;
            try {
                const pedido = await cliente.chamar('GET', `orders/${Number(id)}`);
                const r = await processarPedido(conf, pedido, { ...ctx, forcar: true });
                contar(resumo, r, id);
                if (podeConfirmar(r) && token) await confirmarFeed(conf, cliente, id, token).catch(() => false);
            } catch (erro) {
                if (erro && erro.status === 404) await descartarNaoEncontrado(conf, id).catch(() => null);
                if (resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${id}: ${erro.message}`);
            }
        }
        return resumo;
    } finally {
        emAndamento.delete(chave);
    }
}

/** Importa de novo pedidos já lidos (linhas de pedido_anymarket da mesma empresa), zerando as tentativas. */
async function reprocessar(conf, registros, { req = null, http = null } = {}) {
    const cliente = http || require('./cliente_http').criarCliente(conf, { origem: 'reprocessar' });
    const resultados = [];
    for (const reg of registros) {
        await marcar(reg.ID, { TENTATIVAS: 0, PROXIMA_TENTATIVA: null, USUARIO_ID: Number(req && req.userId) || null });
        try {
            const pedido = await cliente.chamar('GET', `orders/${Number(reg.ANYMARKET_ID)}`);
            const r = await processarPedido(conf, pedido, { req, forcar: true, http: cliente, faturarAgora: true });
            if (podeConfirmar(r) && reg.FEED_TOKEN) await confirmarFeed(conf, cliente, reg.ANYMARKET_ID, reg.FEED_TOKEN).catch(() => false);
            resultados.push({ id: reg.ID, anymarket_id: Number(reg.ANYMARKET_ID), ...r });
        } catch (erro) {
            resultados.push({ id: reg.ID, anymarket_id: Number(reg.ANYMARKET_ID), resultado: 'erro', pendencia: erro.message });
        }
    }
    return resultados;
}

async function rotina(empresas) {
    for (const conf of empresas) {
        try {
            const r = await importar(conf);
            if (r.lidos) console.log(`[anymarket] empresa ${conf.empresaId}: ${r.lidos} pedido(s) lido(s), ${r.importados} importado(s), ${r.com_erro} com erro`);
        } catch (erro) {
            if (!(erro instanceof ErroImportacao)) console.error(`[anymarket] pedidos da empresa ${conf.empresaId}:`, erro.message);
        }
    }
}

module.exports = {
    importar, reprocessar, processarPedido, montar, resolverCliente, produtosDosItens, codigosDoItem, intermediadorDoPedido, transportadoraDoPedido,
    setorDoPedido, ajustarParcelas, confirmarFeed, podeConfirmar, rotina, Pendencia, ErroImportacao, SITUACOES, MAX_TENTATIVAS, ESPERAS_MINUTOS,
    PENDENCIA_INTERMEDIADOR, AVISO_FULL, textoPendencia, registroDo, marcar, descartarNaoEncontrado, usuarioDaGravacao,
};
