const { QueryTypes } = require('sequelize');
const conversao = require('./conversao');
const pagamento = require('./pagamento');

/*
 * Tray — importação dos pedidos da loja (docs/integracao_tray/). Mesmo desenho da Loja Integrada e da Commerceplus, com as
 * regras do desktop (uIntegracaoTray.pas) e os defeitos dele corrigidos (levantamento, seção 5).
 *
 * Leitura: GET /orders?status=<situação> para cada situação escolhida na configuração (as que viram pedido e as que viram
 * orçamento). A lista vem resumida: só o pedido novo ou que mudou (situação ou data de alteração) é lido completo
 * (GET /orders/:id/complete); os demais são pulados sem gravar nada. Pedido com erro NÃO trava os outros (novas tentativas em
 * 5, 15, 60 e 240 minutos, até 5).
 *
 * Controle: cada pedido lido vira uma linha de principal.pedido_tray (única por empresa + id da loja), ligada ao cad_orca por
 * PEDIDO_ID. Pedido que o DESKTOP já importou (cad_orca com TRAY = 'S' e COD_EXTERNO/ID_INTERNA = id da loja) é adotado: a
 * linha passa a apontar para ele e nada é gravado de novo.
 *   SITUACAO  P aguardando · I importado · E com erro (não gravado) · G descartado pelo usuário · C cancelado
 *
 * Ligações (decisão 10): transportadora (fornecedor_transportad_tray_ids), canal de venda (fornecedor_marketplaces_ids com
 * MARKETPLACE = 'TRAY') e produto. Sem a ligação o pedido espera na lista com o motivo; o usuário liga ali mesmo e o pedido é
 * reprocessado (ligacoes.js).
 *
 * Kit (decisão 11): padronizado ligado ao código vira os itens dele, com o preço rateado até fechar com o da loja.
 *
 * Cancelados na loja (decisão 7): lidos por dia de alteração (status=CANCELADO&modified=dia) desde a última conferência, até
 * 7 dias. O pedido importado é cancelado no SAX se não foi faturado nem separado; se já houver pedido de compra, ele continua
 * e a tela avisa. Orçamentos que saíram das listas são consultados um a um, para saber se foram aprovados.
 *
 * Gravação: as peças da gravação única do pedido (controllers/vendas/pedido_venda_gravacao.js `interno`) numa transação:
 * cad_orca + pro_orca + par_orca, impostos, códigos conferidos, auditoria. Depois, o pedido de compra automático (compra.js).
 */

const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const SITUACOES = { P: 'Aguardando', I: 'Importado', E: 'Com erro', G: 'Descartado', C: 'Cancelado' };
const MARKETPLACE = 'TRAY';
const CONSULTAS_AVULSAS = 20;
const DIAS_CANCELADOS = 7;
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
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB TRAY' };

function horaLocal(somaMin = 0) {
    const d = new Date(Date.now() + somaMin * 60000);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ------------------------------------------------------------------------------------------------- pedido_tray

const CAMPOS_REGISTRO = `ID, EMPRESA_ID, NUMERO, PEDIDO_ID, SITUACAO, STATUS_LOJA, MODIFICADO_LOJA, PENDENCIA, TENTATIVAS, VERSAO_PEDIDO,
    IF(PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW(), 'S', 'N') AS PODE_TENTAR`;

async function registroDo(empresaId, numero, transaction = null, travar = false) {
    const [l] = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM ${B('principal')}.pedido_tray
          WHERE EMPRESA_ID = :empresa AND NUMERO = :numero ${travar ? 'FOR UPDATE' : ''}`,
    { empresa: Number(empresaId), numero: String(numero) }, transaction);
    return l || null;
}

/** Registros já lidos de uma lista de ids (para pular sem gravar os que não mudaram): Map(id → registro). */
async function registrosDe(empresaId, numeros) {
    const mapa = new Map();
    for (let k = 0; k < numeros.length; k += 500) {
        const lote = numeros.slice(k, k + 500);
        const linhas = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM ${B('principal')}.pedido_tray WHERE EMPRESA_ID = :empresa AND NUMERO IN (:lote)`,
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
        empresa: conf.empresaId, numero: conversao.idPedido(pedido), forma: conversao.formaPagamento(pedido) || null, mkt: conversao.numeroMarketplace(pedido) || null,
        canal: conversao.canal(pedido).nome || null,
        criado: conversao.dataPedido(pedido), nome: String(r.cliente.nome || '').slice(0, 100) || null, doc: r.cliente.documento || null,
        total: r.totais.total, resumo: JSON.stringify(r),
    };
    await executar(`INSERT INTO ${B('principal')}.pedido_tray (EMPRESA_ID, NUMERO, FORMA_PAGAMENTO, CANAL_VENDA, NUMERO_MARKETPLACE, DATA_PEDIDO_LOJA,
            CLIENTE_NOME, CLIENTE_DOCUMENTO, VALOR_TOTAL, RESUMO, SITUACAO, TENTATIVAS, DATA_CADASTRO)
        VALUES (:empresa, :numero, :forma, :canal, :mkt, :criado, :nome, :doc, :total, :resumo, 'P', 0, NOW())
        ON DUPLICATE KEY UPDATE FORMA_PAGAMENTO = VALUES(FORMA_PAGAMENTO), CANAL_VENDA = VALUES(CANAL_VENDA), NUMERO_MARKETPLACE = VALUES(NUMERO_MARKETPLACE), DATA_PEDIDO_LOJA = VALUES(DATA_PEDIDO_LOJA),
            CLIENTE_NOME = VALUES(CLIENTE_NOME), CLIENTE_DOCUMENTO = IFNULL(VALUES(CLIENTE_DOCUMENTO), CLIENTE_DOCUMENTO),
            VALOR_TOTAL = VALUES(VALOR_TOTAL), RESUMO = VALUES(RESUMO)`, repl);
    return registroDo(conf.empresaId, repl.numero);
}

async function marcar(id, campos, transaction = null) {
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_tray SET ${sets.join(', ')}, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { ...campos, id }, transaction);
}

/** Situação e alteração da loja já tratadas (para a próxima leitura pular o que não mudou). */
const visto = (pedido) => ({ STATUS_LOJA: conversao.statusLoja(pedido) || null, MODIFICADO_LOJA: conversao.modificado(pedido) || null });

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

const unicos = (linhas, campo) => [...new Set(linhas.map((l) => Number(l[campo])))];

/** Códigos ligados na empresa (produto ou padronizado): [{ id, codigo, tipo, grade, agrupador }]. */
async function codigosLigados(empresaId, tipo, codigos) {
    if (!codigos.length) return [];
    const produto = tipo === 'produto';
    const T = `${tipo}_tray`;
    const C = produto ? 'PRODUTO_ID' : 'PADRONIZADO_ID';
    return consultar(`SELECT DISTINCT i.${C} AS id, i.TRAY_ID AS codigo, IFNULL(f.TIPO_IDENTIFICADOR, 'TRAY_ID') AS tipo, TRIM(IFNULL(f.CODIGO_AGRUPADOR_TRAY_ID, '')) AS agrupador,
            ${produto ? 'IFNULL(o.GRADE, 0)' : '0'} AS grade
          FROM ${B('publico')}.${T}_ids i JOIN ${B('publico')}.${produto ? 'cad_prod' : 'cad_padr'} o ON o.CODIGO = i.${C}
          LEFT JOIN ${B('publico')}.${T}_filial f ON f.${C} = i.${C} AND f.EMPRESA_ID = i.EMPRESA_ID
         WHERE i.EMPRESA_ID = :empresa AND i.TRAY_ID IN (:codigos)`, { empresa: Number(empresaId), codigos: codigos.map(Number) });
}

/** Procura um item entre os ligados, na ordem: variação, produto da loja e referência. pais = Map(grade → códigos do pai). */
function acharLigado(ligados, item, pais = new Map()) {
    const de = (codigo, tipos) => (codigo ? ligados.filter((l) => String(l.codigo) === codigo && tipos.includes(l.tipo)) : []);
    if (item.variacao) {
        const v = de(item.variacao, ['VARIACAO_ID']);
        if (v.length) return unicos(v, 'id');
        // Variação cadastrada pelo SAX: o tipo dela é TRAY_ID e o código é o da variação, que só vale com o mesmo produto pai
        const doPai = de(item.variacao, ['TRAY_ID', 'SKU']).filter((l) => l.agrupador === item.produto_loja || (pais.get(Number(l.grade)) || []).includes(item.produto_loja));
        if (doPai.length) return unicos(doPai, 'id');
    }
    const p = de(item.produto_loja, ['TRAY_ID', 'SKU']);
    if (p.length) return unicos(p, 'id');
    return unicos(de(/^\d+$/.test(item.referencia) ? String(Number(item.referencia)) : '', ['REFERENCIA']), 'id');
}

/** Sem código ligado: o "Vínculo pelo SKU" da integração (código do SAX, identificação 1 ou 2). */
async function acharPeloSku(conf, item) {
    if (conf.vinculoSku === 'CODIGO') {
        // Só pela referência: o id da loja é uma numeração própria e bateria com o código de outro produto
        if (!/^[1-9]\d{0,8}$/.test(item.referencia)) return [];
        return unicos(await consultar(`SELECT CODIGO AS id FROM ${B('publico')}.cad_prod WHERE CODIGO = :c`, { c: Number(item.referencia) }), 'id');
    }
    const valores = [...new Set([item.referencia, item.produto_loja].filter(Boolean))];
    if (!valores.length) return [];
    const campo = conf.vinculoSku === 'IDENTIFICACAO_2' ? 'OUTRO_COD' : 'NUM_ORIGINAL';
    return unicos(await consultar(`SELECT CODIGO AS id FROM ${B('publico')}.cad_prod WHERE ${campo} IN (:valores) AND IFNULL(ATIVO, 'S') <> 'N' LIMIT 10`, { valores }), 'id');
}

const r7 = (v) => Math.round((Number(v) || 0) * 1e7) / 1e7;

/**
 * Itens do kit (puro): o valor do item na loja rateado pelo valor de cada produto no cadastro do kit (sem valor, partes
 * iguais); o último leva a sobra, e o unitário com 7 casas fecha com o total. filhos: [{ produto, quantidade, total }].
 */
function ratearKit(item, filhos, padronizado) {
    const total = r2(item.quantidade * item.unitario);
    const soma = filhos.reduce((s, f) => s + (Number(f.total) || 0), 0);
    let resto = total;
    return filhos.map((f, k) => {
        const parte = k === filhos.length - 1 ? resto : r2(total * (soma > 0 ? (Number(f.total) || 0) / soma : 1 / filhos.length));
        resto = r2(resto - parte);
        const quantidade = Number(f.quantidade) * item.quantidade;
        return { produto: Number(f.produto), quantidade, unitario: r7(parte / quantidade), bruto: parte, padronizado, nome: item.nome };
    });
}

const nomeItem = (i) => `código ${[i.produto_loja, i.variacao ? `variação ${i.variacao}` : '', i.referencia ? `referência ${i.referencia}` : ''].filter(Boolean).join(', ') || 'não informado'} (${i.nome})`;

/**
 * Itens → produtos do SAX (kit antes, como o desktop). Devolve { linhas: [{ produto, quantidade, unitario, bruto, padronizado }],
 * problemas, faltam: [posições dos itens sem produto ou com mais de um] }.
 */
async function produtosDosItens(conf, itens) {
    const problemas = [];
    const linhas = [];
    const faltam = [];
    const codigos = [...new Set(itens.flatMap((i) => [i.produto_loja, i.variacao, /^\d{1,9}$/.test(i.referencia) ? String(Number(i.referencia)) : '']).filter((c) => c && Number(c) > 0))];
    const kits = await codigosLigados(conf.empresaId, 'padronizado', codigos);
    const prods = await codigosLigados(conf.empresaId, 'produto', codigos);
    const grades = unicos(prods.filter((l) => Number(l.grade) > 0), 'grade');
    const pais = new Map();
    if (grades.length) {
        const linhasPai = await consultar(`SELECT GRADE_ID AS grade, TRAY_ID AS codigo FROM ${B('publico')}.grade_tray_ids WHERE EMPRESA_ID = :empresa AND GRADE_ID IN (:grades)`, { empresa: conf.empresaId, grades });
        linhasPai.forEach((l) => { if (!pais.has(Number(l.grade))) pais.set(Number(l.grade), []); pais.get(Number(l.grade)).push(String(l.codigo)); });
    }
    for (const it of itens) {
        if (!(it.quantidade > 0)) { problemas.push(`Item ${nomeItem(it)} sem quantidade`); continue; }
        const kit = acharLigado(kits, it);
        if (kit.length > 1) { problemas.push(`Item ${nomeItem(it)} ligado a mais de um kit (${kit.join(', ')}): deixe o código em um só`); continue; }
        if (kit.length === 1) {
            const filhos = (await consultar(`SELECT PROD_SERV AS produto, QUANTIDADE AS quantidade, IFNULL(VALOR_TOTAL, 0) AS total FROM ${B('publico')}.ite_padr WHERE PADRONIZADO = :p ORDER BY SEQ`, { p: kit[0] }))
                .filter((f) => Number(f.produto) > 0 && Number(f.quantidade) > 0);
            if (!filhos.length) problemas.push(`Kit ${kit[0]} (${it.nome}) sem produtos no cadastro de serviços padronizados`);
            else linhas.push(...ratearKit(it, filhos, kit[0]));
            continue;
        }
        let p = acharLigado(prods, it, pais);
        if (!p.length) p = await acharPeloSku(conf, it);
        if (p.length === 1) {
            linhas.push({ produto: p[0], quantidade: it.quantidade, unitario: it.unitario, bruto: r2(it.quantidade * it.unitario), padronizado: 0, nome: it.nome });
            continue;
        }
        faltam.push(it.posicao);
        problemas.push(p.length > 1 ? `Item ${nomeItem(it)} ligado a mais de um produto (${p.slice(0, 5).join(', ')}): use "Ligar produto" para escolher o certo`
            : `Produto não encontrado: ${nomeItem(it)}. Use "Ligar produto" neste pedido`);
    }
    return { linhas, problemas, faltam };
}

async function setorDoPedido(conf) {
    if (conf.setorPedido) return conf.setorPedido;
    if (!conf.id) return 0;
    const [s] = await consultar(`SELECT SETOR_ESTOQUE_ID AS setor FROM ${B('principal')}.integracao_tray_setor_estoq
        WHERE INTEGRACAO_TRAY_ID = :integracao ORDER BY ID LIMIT 1`, { integracao: conf.id });
    return s ? Number(s.setor) || 0 : 0;
}

/** Fornecedor intermediador do canal de venda (fornecedor_marketplaces_ids, MARKETPLACE = 'TRAY'): código, 0 sem a ligação, null sem canal. */
async function intermediadorDoCanal(nome) {
    if (!nome) return null;
    const [f] = await consultar(`SELECT m.FORNECEDOR_ID AS fornecedor FROM ${B('publico')}.fornecedor_marketplaces_ids m
          JOIN ${B('publico')}.cad_forn f ON f.CODIGO = m.FORNECEDOR_ID
         WHERE m.MARKETPLACE = :mkt AND TRIM(m.MARKETPLACE_ID) = :nome ORDER BY m.FORNECEDOR_ID DESC LIMIT 1`, { mkt: MARKETPLACE, nome });
    return f ? Number(f.fornecedor) : 0;
}

/** Transportadora ligada à forma de entrega (fornecedor_transportad_tray_ids): { codigo, prazo } ou null. */
async function transportadoraDoEnvio(codigo) {
    if (!codigo) return null;
    const [t] = await consultar(`SELECT f.CODIGO AS codigo, IFNULL(f.PRAZO_PREVISAO_ENTREGA_DIAS, 0) AS prazo FROM ${B('publico')}.fornecedor_transportad_tray_ids i
          JOIN ${B('publico')}.cad_forn f ON f.CODIGO = i.FORNECEDOR_ID WHERE TRIM(i.TRAY_ID) = :codigo
         ORDER BY (IFNULL(f.ATIVO, 'S') <> 'N') DESC, i.ID LIMIT 1`, { codigo });
    return t ? { codigo: Number(t.codigo), prazo: Number(t.prazo) || 0 } : null;
}

/** Vendedor ligado ao canal (cad_vend.TRAY_ID = canal, como o desktop) ou o padrão. */
async function vendedorDoCanal(conf, nome) {
    const [v] = nome ? await consultar(`SELECT CODIGO AS codigo FROM ${B('publico')}.cad_vend WHERE TRIM(TRAY_ID) = :nome AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`, { nome }) : [];
    return v ? Number(v.codigo) : Number(conf.vendedorPadrao) || 0;
}

/**
 * Prazo de faturamento, como o desktop: previsão de entrega da loja menos o prazo da transportadora (o do estado e da cidade,
 * ou o padrão dela) menos um dia. '' sem a previsão.
 */
async function prazoFaturamento(previsao, transportadora, entrega) {
    if (!previsao || !transportadora) return '';
    const [p] = await consultar(`SELECT f.PRAZO AS prazo FROM ${B('publico')}.municipios m JOIN ${B('publico')}.estados e ON e.CODIGO = m.UF
          JOIN ${B('principal')}.for_prazoporestado f ON f.ESTADO = e.SIGLA AND f.CAPITAL_INTERIOR = m.CAPITAL_INTERIOR
         WHERE e.SIGLA = :uf AND m.NOME = :cidade AND f.LIG_ID_FORNECEDOR = :f LIMIT 1`, { uf: entrega.estado || '', cidade: entrega.cidade || '', f: transportadora.codigo }).catch(() => []);
    const dias = (Number(p && p.prazo) || transportadora.prazo) + 1;
    const d = new Date(`${previsao}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - dias);
    return d.toISOString().slice(0, 10);
}

/** O que falta ligar num pedido (resumo gravado): { transportadora, intermediador, produtos: [posições] }. */
async function ligacoesFaltando(conf, resumo) {
    const c = (resumo && resumo.canal) || {};
    const e = (resumo && resumo.envio) || {};
    const itens = ((resumo && resumo.itens) || []).map((i, k) => ({
        posicao: k + 1, produto_loja: texto(i.codigo), variacao: texto(i.variacao), referencia: texto(i.referencia), nome: i.nome, quantidade: Number(i.quantidade) || 0, unitario: Number(i.preco) || 0,
    }));
    return {
        transportadora: !!e.codigo && !(await transportadoraDoEnvio(e.codigo)),
        intermediador: (await intermediadorDoCanal(c.nome || '')) === 0,
        produtos: itens.length ? (await produtosDosItens(conf, itens)).faltam : [],
    };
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
            if (novos.cidade) novos.codigo_ibge = await codigoIbge(novos.cidade, novos.estado);
            await require('../../geral/cliente').update({ codigo: atual.codigo, ...novos });
            const antes = Object.fromEntries(Object.keys(novos).filter((k) => ROTULOS_CLIENTE[k]).map((k) => [k, atual[k] || '']));
            const depois = Object.fromEntries(Object.keys(novos).filter((k) => ROTULOS_CLIENTE[k]).map((k) => [k, novos[k]]));
            await auditoria.registrar(reqSistema(req), {
                tabela: 'cad_clie', entidade: 'Cliente', registroId: atual.codigo, acao: 'A', antes, depois, rotulos: ROTULOS_CLIENTE,
                descricao: `${atual.apelido || atual.nome}: dados vazios preenchidos pelo pedido da Tray`,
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
        descricao: `${dados.apelido || dados.nome}: cadastrado pelo pedido da Tray`,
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
    const { linhas, problemas: pItens } = await produtosDosItens(conf, itens);
    problemas.push(...pItens);
    const c = conversao.canal(pedido);
    const intermediador = await intermediadorDoCanal(c.nome);
    if (intermediador === 0) problemas.push(`Canal de venda sem ligação: "${c.nome}". Use "Ligar canal de venda" neste pedido`);
    else if (intermediador === null) avisos.push('A loja não informou o canal de venda');
    const envio = conversao.envio(pedido);
    const transportadora = await transportadoraDoEnvio(envio.codigo);
    if (envio.codigo && !transportadora) problemas.push(`Transportadora sem ligação: forma de entrega "${envio.nome}". Use "Ligar transportadora" neste pedido`);
    else if (!envio.codigo) avisos.push('A loja não informou a forma de entrega: o pedido entrou sem transportadora');
    const filial = conf.filialPedido;
    const vendedor = await vendedorDoCanal(conf, c.nome);
    if (!vendedor) problemas.push('Sem vendedor: configure o vendedor padrão na integração');
    const setor = await setorDoPedido(conf);
    if (!setor) problemas.push('Sem setor de estoque: configure o setor dos pedidos ou os setores de estoque na integração');
    const transacao = await require('../../fiscal/tributacao/transacao_venda').codigoDoParametro(filial);
    if (situacao === 'AI' && !transacao) problemas.push('Pedido sem transação de venda: preencha a transação padrão em Empresas > Parâmetros da empresa > Vendas');
    if (!ctx.regras) ctx.regras = await pagamento.regrasDaEmpresa(conf.empresaId, { configuracao: conf });
    const hoje = (conversao.dataPedido(pedido) || horaLocal()).slice(0, 10);
    const pg = pagamento.calcular(pedido, ctx.regras, { hoje, pago: situacao === 'AI' });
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
    const prazo = await prazoFaturamento(previsao, transportadora, entrega);
    const cab = {
        FILIAL: filial, VENDEDOR: vendedor, SETOR: setor, TABELA_PRECO_ID: conf.tabelaPrecoProduto || 0,
        FORMA_PAGAMENTO: pg.forma_pagamento_id || conf.formaPagamentoPadrao || 0, TRANSPORTADORA: transportadora ? transportadora.codigo : 0,
        FRETE: conf.fretePedido || 'C', VALOR_FRETE: pg.frete, OUTRAS_DESPESAS: pg.outras_despesas, ADIC_FINANCEIRO: pg.acrescimo,
        ID_INTERNA: numero.slice(0, 30), COD_EXTERNO: Number(numero.replace(/\D/g, '').slice(0, 15)) || 0, TIPO_PEDIDO: conf.tipoPedido || 0,
        TRAY: 'S', MARKETPLACE: 'S', EMPRESA_TRAY_ID: conf.empresaId, MARKETPLACE_INTERMEDIADOR_ID: intermediador || null,
        PEDIDO_PARCEIRO_PRECODE: conversao.numeroMarketplace(pedido) || null,
        ...(previsao ? { PREVISAO_ENTREGA: previsao } : {}), ...(prazo ? { DATA_PRAZO_FATURAMENTO: prazo } : {}),
        OBSERVACOES: v.paraLatin1(conversao.observacao(pedido)).slice(0, 60000),
        ENDERECO_CLI: entrega.endereco || '', NUMERO_CLI: entrega.numero || '', COMPLEMENTO_CLI: entrega.complemento || '', BAIRRO_CLI: entrega.bairro || '',
        CIDADE_CLI: entrega.cidade || '', ESTADO_CLI: entrega.estado || '', CEP_CLI: entrega.cep || '',
        CODIGO_IBGE_CLI: await codigoIbge(entrega.cidade, entrega.estado),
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
        for (const p of m.produtos) if (p.padronizado) await g.atualizar('pro_orca', { PADRONIZADO: p.padronizado }, { ORCAMENTO: id, SEQUENCIA: p.sequencia }, t);
        // "Separar produtos automaticamente" (SEPARAR_PRODUTOS_PEDIDO, como o desktop): quantidade separada = quantidade
        if (conf.separarProdutos) await executar(`UPDATE ${B('principal')}.pro_orca SET QTDE_SEPARADA = QUANTIDADE WHERE ORCAMENTO = :id`, { id }, t);
        await marcar(registro.ID, {
            PEDIDO_ID: id, SITUACAO: 'I', PENDENCIA: textoPendencia(avisos), MENSAGEM: avisos.join('\n') || null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
            ...visto(pedido), ...(aprovado && conf.gerarCompra ? { COMPRA_SITUACAO: 'PENDENTE', COMPRA_TENTATIVAS: 0, COMPRA_PROXIMA: null } : {}),
        }, t);
        return id;
    });
    if (codigo < 0) return { resultado: 'sem_mudanca', pedido_id: -codigo };

    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (versao && versao.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(versao.versao).slice(0, 40) });
    const resumoLog = await gravacao().resumoParaLog(codigo).catch(() => null);
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: m.situacao === 'AI' ? 'Pedido de venda' : 'Orçamento de venda', registroId: codigo, acao: 'I', depois: resumoLog,
        descricao: `nº ${codigo} incluído pela integração Tray (pedido ${numero} da loja)${cliente.criado ? '; cliente cadastrado' : ''}`,
    });
    // "Integrar estoque ao sincronizar pedidos" (INTEGRAR_ESTOQUE_PEDIDO): o estoque dos produtos vai de novo à loja
    if (conf.estoqueAoImportar) {
        await require('./fila').enfileirarProdutos(conf, m.produtos.map((p) => p.produto), { estoque: true, preco: false })
            .catch((e) => console.error('[tray] estoque ao importar:', e.message));
    }
    if (m.situacao === 'AI') await gerarCompra(conf, codigo, ctx);
    return { resultado: 'importado', pedido_id: codigo, situacao: m.situacao, cliente_criado: cliente.criado, pendencia: textoPendencia(avisos) };
}

/** Pedido de compra automático (decisão 12). Erro fica na linha do pedido, com nova tentativa; nunca derruba a importação. */
async function gerarCompra(conf, codigo, ctx) {
    if (!conf.gerarCompra) return null;
    return require('./compra').gerar(conf, codigo, { req: ctx.req }).catch((e) => { console.error(`[tray] compra do pedido ${codigo}:`, e.message); return null; });
}

/** Pedido que o desktop já tinha importado (antes de a empresa passar para a web): só liga a linha a ele. */
async function adotarDoDesktop(conf, pedido, registro) {
    const numero = conversao.idPedido(pedido);
    const [o] = await consultar(`SELECT o.CODIGO AS codigo, o.SITUACAO AS situacao FROM ${B('principal')}.cad_orca o
        WHERE o.TRAY = 'S' AND (o.COD_EXTERNO = :externo OR o.ID_INTERNA = :numero) AND (IFNULL(o.EMPRESA_TRAY_ID, 0) IN (0, :empresa) OR o.FILIAL = :filial)
        ORDER BY (o.EMPRESA_TRAY_ID = :empresa) DESC, (o.SITUACAO <> 'CA') DESC, o.CODIGO DESC LIMIT 1`,
    { empresa: conf.empresaId, filial: conf.filialPedido, numero: numero.slice(0, 30), externo: Number(numero.replace(/\D/g, '').slice(0, 15)) || -1 });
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
    const pg = pagamento.calcular(pedido, ctx.regras, { hoje: (conversao.dataPedido(pedido) || horaLocal()).slice(0, 10), pago: true });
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
            ...(conf.gerarCompra ? { COMPRA_SITUACAO: 'PENDENTE', COMPRA_TENTATIVAS: 0, COMPRA_PROXIMA: null } : {}),
        }, t);
        return true;
    });
    if (!ok) return marcarImportado(registro, pedido);
    const nova = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (nova && nova.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(nova.versao).slice(0, 40) });
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: 'Pedido de venda', registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES.EA, data_pedido: '' }, depois: { situacao: v.SITUACOES.AI, data_pedido: v.dataBr(quando.data) },
        descricao: `nº ${codigo} aprovado pela integração Tray: pedido ${numero} aprovado na loja`,
    });
    await gerarCompra(conf, codigo, ctx);
    return { resultado: 'aprovado', pedido_id: codigo };
}

async function marcarAviso(registro, pedido, aviso) {
    await marcar(registro.ID, { SITUACAO: 'I', PENDENCIA: textoPendencia([aviso]), MENSAGEM: aviso, ...visto(pedido) });
    return { resultado: 'pendencia', pedido_id: Number(registro.PEDIDO_ID), pendencia: aviso };
}
/** Pedidos de compra gerados para a venda e ainda não cancelados. */
async function comprasDaVenda(codigo, transaction = null) {
    return (await consultar(`SELECT DISTINCT a.PEDIDO_COMPRA_ID AS c FROM ${B('principal')}.pedido_compra_automatico a JOIN ${B('principal')}.cad_comp o ON o.CODIGO = a.PEDIDO_COMPRA_ID
        WHERE a.PEDIDO_VENDA_ID = :codigo AND o.SITUACAO <> 'CA' ORDER BY 1`, { codigo }, transaction)).map((l) => Number(l.c));
}

/** Cancelado na loja (decisão 7): cancela no SAX se não foi faturado nem separado; o pedido de compra continua, com aviso. */
async function cancelarNoSax(conf, pedido, registro, ctx) {
    const v = vendas();
    const codigo = Number(registro.PEDIDO_ID);
    const numero = conversao.idPedido(pedido);
    if (!conf.verificarCancelados) return marcarAviso(registro, pedido, `Cancelado na loja: cancele o pedido ${codigo} no MaestriaTech (a opção "Cancelar no MaestriaTech os pedidos cancelados na loja" está desligada)`);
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
        await v.gravarObservacao(codigo, Number(ctx.req && ctx.req.userId) || 0, `Motivo do cancelamento : pedido ${numero} cancelado na Tray`, quando, t);
        const compras = await comprasDaVenda(codigo, t);
        const aviso = compras.length ? `Cancelado no MaestriaTech, mas o pedido de compra ${compras.join(', ')} continua: cancele-o em Compras, se for o caso` : null;
        await marcar(registro.ID, {
            SITUACAO: 'C', PENDENCIA: textoPendencia([aviso]), MENSAGEM: aviso || 'Cancelado na loja e no MaestriaTech', ...visto(pedido),
            ...(compras.length ? {} : { COMPRA_SITUACAO: null, COMPRA_PROXIMA: null }),
        }, t);
        return { cancelado: true, antes: atual, compra: aviso };
    });
    if (r.aviso) return marcarAviso(registro, pedido, r.aviso);
    if (r.ja) {
        await marcar(registro.ID, { SITUACAO: 'C', ...visto(pedido) });
        return { resultado: 'sem_mudanca', pedido_id: codigo };
    }
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: v.entidade(r.antes), registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES[r.antes.situacao], motivo: '' },
        depois: { situacao: v.SITUACOES.CA, data_cancelamento: v.dataBr(quando.data), motivo: `Pedido ${numero} cancelado na Tray` },
        descricao: `nº ${codigo} cancelado pela integração Tray (cancelado na loja)`,
    });
    return { resultado: 'cancelado', pedido_id: codigo, pendencia: r.compra };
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
    // Importado: só a troca de situação interessa (a loja muda "modified" a cada nota e rastreio que o SAX envia)
    if (['I', 'G', 'C'].includes(registro.SITUACAO) && igual) return true;
    if (registro.SITUACAO === 'P' && mesmaVersao) return true;
    if (registro.SITUACAO === 'E' && mesmaVersao && (registro.PODE_TENTAR !== 'S' || Number(registro.TENTATIVAS) >= MAX_TENTATIVAS)) return true;
    return false;
}

/**
 * Um pedido da loja (Order do /complete). ctx: { http, req, forcar, regras, anterior (registro já lido) }.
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
                MENSAGEM: situacaoLoja === 'cancelado' ? `Cancelado na loja (${conversao.statusLoja(pedido)}): não entra no MaestriaTech`
                    : `Situação "${conversao.statusLoja(pedido) || 'não informada'}" na loja: não está entre as escolhidas para virar pedido ou orçamento`,
            });
            return { resultado: 'ignorado' };
        }
        const m = await montar(conf, pedido, ctx, situacao);
        return await gravarNovo(conf, pedido, registro, m, ctx);
    } catch (erro) {
        if (!(erro instanceof Pendencia)) console.error(`[tray] pedido ${conversao.idPedido(pedido)}:`, erro && erro.message);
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

/** Lê as situações escolhidas (as de pedido antes) e devolve os pedidos resumidos, sem repetir. Falha numa não perde as outras. */
async function lerDaLoja(conf, cliente, resumo) {
    const porId = new Map();
    const consultas = [...(conf.sincronizarPedidos ? conf.statusPedido : []), ...(conf.sincronizarOrcamentos ? conf.statusOrcamento : [])];
    let falhas = 0;
    let primeira = null;
    for (const status of [...new Set(consultas)]) {
        let r;
        try {
            r = await cliente.listarPaginas('orders', { status });
        } catch (erro) {
            if (erro.configuracao || erro.desligado) throw erro;
            falhas += 1; primeira = primeira || erro;
            resumo.mensagens.push(`Não foi possível ler os pedidos "${status}": ${erro.message}`);
            continue;
        }
        if (r.erro) resumo.mensagens.push(`Leitura dos pedidos "${status}" interrompida na página ${r.paginas + 1}: ${r.erro.message}`);
        for (const p of r.itens) {
            const id = conversao.idPedido(p);
            // A busca da loja é por parte do nome: confere a situação de cada pedido
            if (id && !porId.has(id) && conversao.statusLoja(p).toUpperCase() === status.toUpperCase()) porId.set(id, p);
        }
    }
    if (falhas && falhas === new Set(consultas).size) throw primeira;
    return [...porId.values()];
}

/** Lê o pedido completo e o processa. Falha na leitura conta como erro só deste pedido. */
async function lerEProcessar(conf, numero, ctx, resumo) {
    let r;
    try {
        const pedido = await lerPedido(ctx.http, numero);
        r = pedido ? await processarPedido(conf, pedido, ctx) : { resultado: 'erro', pendencia: 'a loja não devolveu o pedido' };
    } catch (erro) {
        if (erro.configuracao || erro.desligado) throw erro;
        r = { resultado: 'erro', pendencia: `não foi possível ler o pedido: ${erro.message}` };
    }
    contar(resumo, r, numero);
    return r;
}

const diaLocal = (soma = 0) => horaLocal(soma * 1440).slice(0, 10);

/** Dias a conferir (puro): do último conferido até hoje, no máximo DIAS_CANCELADOS. */
function diasDosCancelados(ultimo, hoje) {
    const dias = [];
    const d = new Date(`${hoje}T12:00:00Z`);
    for (let k = 0; k < DIAS_CANCELADOS; k += 1) {
        const dia = d.toISOString().slice(0, 10);
        dias.unshift(dia);
        if (!ultimo || dia <= ultimo) break;
        d.setUTCDate(d.getUTCDate() - 1);
    }
    return dias;
}

/** Pedidos cancelados na loja: só interessam os que já estão no SAX ou na lista. */
async function conferirCancelados(conf, ctx, resumo) {
    const hoje = diaLocal();
    for (const dia of diasDosCancelados(conf.ultimoCancelado, hoje)) {
        const { itens, erro } = await ctx.http.listarPaginas('orders', { status: 'CANCELADO', modified: dia });
        const pedidos = itens.filter((p) => conversao.idPedido(p) && conversao.cancelada(conversao.statusLoja(p)));
        const ids = pedidos.map(conversao.idPedido);
        const conhecidos = await registrosDe(conf.empresaId, ids);
        const doDesktop = ids.length ? new Set((await consultar(`SELECT DISTINCT ID_INTERNA AS id FROM ${B('principal')}.cad_orca WHERE TRAY = 'S' AND SITUACAO <> 'CA' AND COD_EXTERNO IN (:ids)`,
            { ids: ids.map(Number).filter((x) => x > 0).concat(-1) })).map((l) => String(l.id))) : new Set();
        for (const p of pedidos) {
            const id = conversao.idPedido(p);
            const anterior = conhecidos.get(id);
            if (!anterior && !doDesktop.has(id)) continue;
            if (semMudanca(anterior, p)) continue;
            await lerEProcessar(conf, id, ctx, resumo);
        }
        if (erro) throw erro;
        await executar(`UPDATE ${B('principal')}.integracao_tray SET DATA_ULTIMO_PEDIDO_CANCELADO = :dia WHERE ID = :id`, { dia, id: conf.id });
    }
}

/** Orçamentos importados que saíram das listas: lê um a um (cada um a cada 6 horas, 30 dias) para saber se foram aprovados ou cancelados. */
async function conferirOrcamentos(conf, presentes, ctx, resumo) {
    const linhas = await consultar(`SELECT p.ID AS id, p.NUMERO AS numero, p.STATUS_LOJA AS status FROM ${B('principal')}.pedido_tray p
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
            contar(resumo, await marcarAviso(registro, pedido, `Situação "${conversao.statusLoja(pedido)}" na loja: confira o orçamento ${registro.PEDIDO_ID} e aprove ou cancele no MaestriaTech`), l.numero);
            continue;
        }
        contar(resumo, await processarPedido(conf, pedido, ctx), l.numero);
    }
}

/** Importa os pedidos da loja (rotina ou "Sincronizar pedidos"). opcoes: { req, http (testes) }. */
async function importar(conf, { req = null, http = null } = {}) {
    if (!conf || !conf.ativo) throw new ErroImportacao('A integração Tray desta empresa está desligada.');
    if (conf.processadoPor !== 'WEB') throw new ErroImportacao('Os pedidos desta empresa são importados pelo MaestriaTech desktop. Para importar pelo MaestriaTech, escolha "MaestriaTech" em "Quem processa" na tela da integração.');
    if (!conf.sincronizarPedidos && !conf.sincronizarOrcamentos) throw new ErroImportacao('Ligue "Importar pedidos" ou "Importar orçamentos" na tela da integração.');
    if (!(conf.sincronizarPedidos && conf.statusPedido.length) && !(conf.sincronizarOrcamentos && conf.statusOrcamento.length)) throw new ErroImportacao('Escolha na tela da integração as situações da loja que viram pedido ou orçamento.');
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
            const anterior = anteriores.get(id) || null;
            if (semMudanca(anterior, pedido)) contar(resumo, { resultado: anterior.SITUACAO === 'G' ? 'ignorado' : 'sem_mudanca' }, id);
            else await lerEProcessar(conf, id, ctx, resumo);
        }
        const conferir = async (nome, trabalho) => {
            try { await trabalho(); } catch (erro) { resumo.mensagens.push(`Conferência dos ${nome} interrompida: ${erro.message}`); }
        };
        await conferir('cancelados', () => conferirCancelados(conf, ctx, resumo));
        await conferir('orçamentos', () => conferirOrcamentos(conf, new Set(pedidos.map(conversao.idPedido)), ctx, resumo));
        return resumo;
    } finally {
        emAndamento.delete(chave);
    }
}

/** Pedido completo da loja (GET /orders/:id/complete), ou null. */
async function lerPedido(cliente, numero) {
    const p = conversao.abrir(await cliente.chamar('GET', `orders/${encodeURIComponent(numero)}/complete`));
    return p && conversao.idPedido(p) ? p : null;
}

/** Reprocessa pedidos já lidos (linhas de pedido_tray da mesma empresa), zerando as tentativas. */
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
            if (r.importados || r.aprovados || r.cancelados || r.com_erro) {
                console.log(`[tray] empresa ${conf.empresaId}: ${r.lidos} pedido(s) lido(s), ${r.importados} importado(s), ${r.aprovados} aprovado(s), ${r.cancelados} cancelado(s), ${r.com_erro} com erro`);
            }
        } catch (erro) {
            if (!(erro instanceof ErroImportacao)) console.error(`[tray] pedidos da empresa ${conf.empresaId}:`, erro.message);
        }
        try { await require('./compra').pendentes(conf); } catch (erro) { console.error(`[tray] compras da empresa ${conf.empresaId}:`, erro.message); }
    }
}

module.exports = {
    importar, reprocessar, processarPedido, montar, resolverCliente, produtosDosItens, acharLigado, ratearKit, setorDoPedido, intermediadorDoCanal, transportadoraDoEnvio,
    ligacoesFaltando, ajustarParcelas, semMudanca, lerDaLoja, lerPedido, conferirCancelados, conferirOrcamentos, diasDosCancelados, comprasDaVenda, rotina, Pendencia,
    ErroImportacao, SITUACOES, MAX_TENTATIVAS,
    ESPERAS_MINUTOS, MARKETPLACE, textoPendencia,
};
