const { QueryTypes } = require('sequelize');
const conversao = require('./conversao');
const pagamento = require('./pagamento');

/*
 * SIS eCommerce — importação dos pedidos da loja (docs/integracao_sisecommerce/). Mesmo desenho da Loja Integrada
 * (services/integracao/lojaintegrada/pedidos.js), com as regras do desktop (uIntegracaoSISeCommerce.pas) e os defeitos
 * dele corrigidos (levantamento, seção 5).
 *
 * Leitura (como o desktop, que é o que a API da loja oferece): GET /pedidos?status=<status dos orçamentos>&pagina=n e
 * GET /pedidos?status=<status dos pedidos>&pagina=n, até a página vir vazia. A loja não filtra por data: todos os pedidos
 * que continuam no status voltam a cada leitura — os que já entraram são pulados sem gravar nada (mesmo status da última
 * leitura), e pedido com erro NÃO trava os demais (novas tentativas em 5, 15, 60 e 240 minutos, até 5).
 *
 * Controle: cada pedido lido vira uma linha de principal.pedido_sisecommerce (única por empresa + id da loja), ligada ao
 * cad_orca por PEDIDO_ID. Pedido que o DESKTOP já importou (cad_orca com SISECOMMERCE = 'S', mesma empresa da integração
 * e ID_INTERNA = id) é adotado: a linha passa a apontar para ele e nada é gravado de novo.
 *   SITUACAO  P aguardando · I importado · E com erro (não gravado) · G descartado pelo usuário
 *
 * Situação (decisão 2): status dos pedidos → AI; status dos orçamentos → EA; orçamento importado que aparece depois no
 * status dos pedidos → AI, se não foi faturado nem alterado no SAX (o desktop aprovava quando mudava a data do pedido).
 *
 * Gravação: as peças da gravação única do pedido (controllers/vendas/pedido_venda_gravacao.js `interno`) numa transação:
 * cad_orca + pro_orca + par_orca, impostos, códigos conferidos, auditoria. Campos próprios da SIS, como o desktop:
 * SISECOMMERCE = 'S', EMPRESA_SISECOMMERCE_ID (empresa da integração), MARKETPLACE_INTERMEDIADOR_ID (fornecedor do canal de
 * venda), FILIAL e DEPART (filial e centro de custo do canal), PEDIDO_PARCEIRO_PRECODE (código da venda no marketplace).
 */

const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const SITUACOES = { P: 'Aguardando', I: 'Importado', E: 'Com erro', G: 'Descartado' };
const MARKETPLACE = 'SISECOMMERCE';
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
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB SIS ECOMMERCE' };

function horaLocal(somaMin = 0) {
    const d = new Date(Date.now() + somaMin * 60000);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ------------------------------------------------------------------------------------------------- pedido_sisecommerce

const CAMPOS_REGISTRO = `ID, EMPRESA_ID, NUMERO, PEDIDO_ID, SITUACAO, STATUS_LOJA, PENDENCIA, TENTATIVAS, VERSAO_PEDIDO,
    IF(PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW(), 'S', 'N') AS PODE_TENTAR`;

async function registroDo(empresaId, numero, transaction = null, travar = false) {
    const [l] = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM ${B('principal')}.pedido_sisecommerce
          WHERE EMPRESA_ID = :empresa AND NUMERO = :numero ${travar ? 'FOR UPDATE' : ''}`,
    { empresa: Number(empresaId), numero: String(numero) }, transaction);
    return l || null;
}

/** Registros já lidos de uma lista de ids (para pular sem gravar os que não mudaram): Map(id → registro). */
async function registrosDe(empresaId, numeros) {
    const mapa = new Map();
    for (let k = 0; k < numeros.length; k += 500) {
        const lote = numeros.slice(k, k + 500);
        const linhas = await consultar(`SELECT ${CAMPOS_REGISTRO} FROM ${B('principal')}.pedido_sisecommerce WHERE EMPRESA_ID = :empresa AND NUMERO IN (:lote)`,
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
    const r = conversao.resumo(pedido, { documento: doc, conf });
    const repl = {
        empresa: conf.empresaId, numero: conversao.idPedido(pedido), forma: pagamento.codigoForma(pedido).slice(0, 100) || null,
        canal: conversao.canal(pedido).nome.slice(0, 100) || conversao.canal(pedido).id.slice(0, 100) || null,
        criado: conversao.dataLoja(pedido.data), nome: String(r.cliente.nome || '').slice(0, 100) || null, doc: r.cliente.documento || null,
        total: r2(pedido.totais && pedido.totais.total), resumo: JSON.stringify(r),
    };
    await executar(`INSERT INTO ${B('principal')}.pedido_sisecommerce (EMPRESA_ID, NUMERO, FORMA_PAGAMENTO, CANAL_VENDA, DATA_PEDIDO_LOJA,
            CLIENTE_NOME, CLIENTE_DOCUMENTO, VALOR_TOTAL, RESUMO, SITUACAO, TENTATIVAS, DATA_CADASTRO)
        VALUES (:empresa, :numero, :forma, :canal, :criado, :nome, :doc, :total, :resumo, 'P', 0, NOW())
        ON DUPLICATE KEY UPDATE FORMA_PAGAMENTO = VALUES(FORMA_PAGAMENTO), CANAL_VENDA = VALUES(CANAL_VENDA), DATA_PEDIDO_LOJA = VALUES(DATA_PEDIDO_LOJA),
            CLIENTE_NOME = VALUES(CLIENTE_NOME), CLIENTE_DOCUMENTO = IFNULL(VALUES(CLIENTE_DOCUMENTO), CLIENTE_DOCUMENTO),
            VALOR_TOTAL = VALUES(VALOR_TOTAL), RESUMO = VALUES(RESUMO)`, repl);
    return registroDo(conf.empresaId, repl.numero);
}

async function marcar(id, campos, transaction = null) {
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_sisecommerce SET ${sets.join(', ')}, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { ...campos, id }, transaction);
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
        PROXIMA_TENTATIVA: tentativas < MAX_TENTATIVAS && espera ? horaLocal(espera) : null, STATUS_LOJA: pagamento.codigoStatus(pedido) || null,
    });
    return { resultado: 'erro', pendencia: textoPendencia(lista) };
}

// ------------------------------------------------------------------------------------------------- cadastros do pedido

/**
 * Itens → produtos do SAX. Pelo SKU do item (produto_sisecommerce_ids da empresa, como o desktop) e, sem ele, pelo id_sku;
 * não achando, pelo serviço padronizado (padronizado_sisecommerce_ids), que vira os produtos dele.
 * Devolve { linhas: [{ produto, quantidade, unitario, padronizado, nome }], problemas }.
 */
async function produtosDosItens(empresaId, itens) {
    const codigos = [...new Set(itens.flatMap((i) => [i.sku, i.id_sku]).filter(Boolean))];
    const problemas = [];
    const linhas = [];
    if (!codigos.length) return { linhas, problemas: itens.length ? ['Itens do pedido sem SKU'] : [] };
    const prods = await consultar(`SELECT TRIM(i.SISECOMMERCE_ID) AS codigo, i.PRODUTO_ID AS produto FROM ${B('publico')}.produto_sisecommerce_ids i
        JOIN ${B('publico')}.cad_prod p ON p.CODIGO = i.PRODUTO_ID WHERE i.EMPRESA_ID = :empresa AND TRIM(i.SISECOMMERCE_ID) IN (:codigos)`, { empresa: Number(empresaId), codigos });
    const pads = await consultar(`SELECT TRIM(i.SISECOMMERCE_ID) AS codigo, i.PADRONIZADO_ID AS padronizado FROM ${B('publico')}.padronizado_sisecommerce_ids i
        WHERE i.EMPRESA_ID = :empresa AND TRIM(i.SISECOMMERCE_ID) IN (:codigos)`, { empresa: Number(empresaId), codigos });
    const achar = (lista, campo, codigo) => [...new Set(lista.filter((l) => l.codigo === codigo).map((l) => Number(l[campo])))];
    const consulta = require('../../vendas/padronizado/consulta');
    for (const it of itens) {
        let encontrado = false;
        for (const codigo of [it.sku, it.id_sku].filter(Boolean)) {
            const p = achar(prods, 'produto', codigo);
            if (p.length > 1) { problemas.push(`SKU ${codigo} (${it.nome}) ligado a mais de um produto (${p.join(', ')}): deixe o código em um produto só`); encontrado = true; break; }
            if (p.length === 1) { linhas.push({ produto: p[0], quantidade: it.quantidade, unitario: it.unitario, padronizado: 0, nome: it.nome }); encontrado = true; break; }
            const s = achar(pads, 'padronizado', codigo);
            if (s.length > 1) { problemas.push(`SKU ${codigo} (${it.nome}) ligado a mais de um serviço padronizado (${s.join(', ')})`); encontrado = true; break; }
            if (s.length === 1) {
                const filhos = (await consulta.itens(s[0])).filter((f) => f.produto > 0 && f.quantidade > 0);
                if (!filhos.length) problemas.push(`Serviço padronizado ${s[0]} (${it.nome}) sem produtos cadastrados`);
                else {
                    // Valor da loja rateado pelos produtos do padronizado, na proporção do valor de cada um no cadastro
                    // (o desktop usava o preço do cadastro e a quantidade do item, sem a do padronizado)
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
            problemas.push(`Produto não encontrado: SKU ${it.sku || it.id_sku} (${it.nome}). Ligue o código ao produto em Produtos > Mais ações > SIS eCommerce`);
        }
    }
    return { linhas, problemas };
}

/**
 * Vendedor: o do cupom, depois o do canal de venda (vendedores_sax_sisecommerce, como o desktop, mas só da integração
 * desta empresa ou das linhas antigas sem integração) e, sem nenhum, o vendedor padrão (o desktop deixava o pedido sem
 * vendedor quando não havia cupom).
 */
async function vendedorDoPedido(conf, pedido, avisos) {
    const cupom = conversao.cupom(pedido);
    const canal = conversao.canal(pedido).id;
    for (const codigo of [cupom, canal].filter(Boolean)) {
        const [v] = await consultar(`SELECT v.USUARIO_ID AS codigo FROM ${B('principal')}.vendedores_sax_sisecommerce v
            JOIN ${B('publico')}.cad_vend c ON c.CODIGO = v.USUARIO_ID
           WHERE (v.INTEGRACAO_SISECOMMERCE_ID = :integracao OR v.INTEGRACAO_SISECOMMERCE_ID IS NULL) AND UPPER(TRIM(v.SISECOMMERCE_ID)) = :codigo
           ORDER BY (v.INTEGRACAO_SISECOMMERCE_ID IS NULL), v.ID LIMIT 1`, { integracao: Number(conf.id) || 0, codigo: codigo.toUpperCase() });
        if (v) return Number(v.codigo);
    }
    if (cupom && avisos) avisos.push(`Cupom ${cupom} sem vendedor ligado: entrou com o vendedor padrão`);
    return Number(conf.vendedorPadrao) || 0;
}

async function setorDoPedido(conf) {
    if (conf.setorPedido) return conf.setorPedido;
    if (!conf.id) return 0;
    const [s] = await consultar(`SELECT SETOR_ESTOQUE_ID AS setor FROM ${B('principal')}.integracao_sisecommerce_setor_est
        WHERE INTEGRACAO_SISECOMMERCE_ID = :integracao ORDER BY ID LIMIT 1`, { integracao: conf.id });
    return s ? Number(s.setor) || 0 : 0;
}

/**
 * Canal de venda → intermediador (fornecedor com o código do canal em Fornecedores > Marketplaces, MARKETPLACE =
 * 'SISECOMMERCE', pelo nome e depois pelo id, como o desktop), filial e centro de custo do canal. Sem intermediador o pedido
 * não entra (como o desktop: a NF-e de venda por marketplace precisa dele). Canal sem filial: empresa da integração.
 */
async function canalDoPedido(conf, pedido, avisos) {
    const c = conversao.canal(pedido);
    const codigos = [c.nome, c.id].filter(Boolean);
    if (!codigos.length) return { problema: 'Pedido sem canal de venda (canal_venda_id)' };
    for (const codigo of codigos) {
        const [f] = await consultar(`SELECT m.FORNECEDOR_ID AS fornecedor, IFNULL(m.FILIAL_SISECOMMERCE_ID, 0) AS filial, IFNULL(m.CENTRO_CUSTO_SISECOMMERCE_ID, 0) AS centro
              FROM ${B('publico')}.fornecedor_marketplaces_ids m JOIN ${B('publico')}.cad_forn f ON f.CODIGO = m.FORNECEDOR_ID
             WHERE m.MARKETPLACE = :mkt AND TRIM(m.MARKETPLACE_ID) = :codigo ORDER BY m.FORNECEDOR_ID DESC LIMIT 1`, { mkt: MARKETPLACE, codigo });
        if (!f) continue;
        let filial = Number(f.filial) || 0;
        if (filial) {
            const [e] = await consultar(`SELECT FILIAL AS f FROM ${B('principal')}.empresas WHERE FILIAL = :filial`, { filial });
            if (!e) { avisos.push(`A filial ${filial} do canal ${c.nome || c.id} não existe: o pedido entrou na empresa da integração`); filial = 0; }
        } else {
            avisos.push(`O canal ${c.nome || c.id} não tem filial no fornecedor intermediador: o pedido entrou na empresa da integração`);
        }
        return { intermediador: Number(f.fornecedor), filial: filial || conf.empresaId, centro: Number(f.centro) || 0 };
    }
    return {
        problema: `Intermediador do canal de venda ${[c.id, c.nome].filter(Boolean).join(' - ')} não encontrado: informe o código do canal no fornecedor intermediador (Fornecedores > Marketplaces, SIS eCommerce)`,
    };
}

/** Transportadora: pela forma de envio (cad_forn.SISECOMMERCE_ID) ou a padrão. Sem nenhuma, entra sem transportadora. */
async function transportadoraDoPedido(conf, pedido, avisos) {
    const e = conversao.envio(pedido);
    if (e.codigo) {
        const [t] = await consultar(`SELECT CODIGO AS codigo FROM ${B('publico')}.cad_forn WHERE TRIM(SISECOMMERCE_ID) = :codigo ORDER BY CODIGO LIMIT 1`, { codigo: e.codigo });
        if (t) return Number(t.codigo);
        if (avisos) avisos.push(`Forma de envio ${e.codigo}${e.nome ? ` - ${e.nome}` : ''} sem transportadora ligada: entrou com a transportadora padrão`);
    }
    if (!conf.transportadoraPadrao && avisos) avisos.push('Sem transportadora padrão: o pedido entrou sem transportadora');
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
 * do cadastro estiver vazio, e então todo junto) — o desktop sobrescrevia o endereço (decisão 5). Novo: cadastrado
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
                descricao: `${atual.apelido || atual.nome}: dados vazios preenchidos pelo pedido da SIS eCommerce`,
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
        descricao: `${dados.apelido || dados.nome}: cadastrado pelo pedido da SIS eCommerce`,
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

/**
 * "Calcular IPI ao importar pedidos" (CALCULAR_IPI_PEDIDO, como o desktop): o preço da loja já tem o IPI dentro, então
 * o unitário de cada item com IPI é tirado dele (alíquota % → divide por 1 + %; valor por unidade → subtrai), para o
 * total do SAX (produtos + IPI) ficar igual ao da loja. Devolve true se mudou algum item.
 */
function tirarIpiDosPrecos(produtos, imp) {
    let mudou = false;
    for (const p of produtos) {
        const i = imp.produtos.get(p.sequencia);
        const c = i && i.colunas;
        const aliq = Number(c && c.ALIQ_VAL_IPI) || 0;
        if (!(aliq > 0)) continue;
        const unitario = c.TIPO_TRIBUT_IPI === 'V' ? p.unitario - aliq : p.unitario / (1 + aliq / 100);
        if (unitario > 0) {
            p.unitario = Math.round(unitario * 1e7) / 1e7;
            p.bruto = r2(p.quantidade * p.unitario);
            mudou = true;
        }
    }
    return mudou;
}

/** Tudo o que o pedido precisa antes de gravar (não grava nada). Pendência que impede → Pendencia; as demais → avisos. */
async function montar(conf, pedido, ctx, situacao) {
    const problemas = [];
    const avisos = [];
    const doc = conversao.documentoDoPedido(pedido);
    if (!doc.documento) problemas.push(doc.invalido ? `CPF/CNPJ inválido no pedido da loja (${doc.invalido})` : 'Pedido sem CPF/CNPJ do cliente');
    const entrega = conversao.endereco(pedido.endereco_entrega) || {};
    if (!entrega.endereco || !entrega.cep) problemas.push('Pedido sem endereço de entrega (logradouro e CEP)');
    const itens = conversao.itens(pedido);
    if (!itens.length) problemas.push('Pedido sem produtos');
    const { linhas, problemas: pItens } = await produtosDosItens(conf.empresaId, itens);
    problemas.push(...pItens);
    const canal = await canalDoPedido(conf, pedido, avisos);
    if (canal.problema) problemas.push(canal.problema);
    const filial = canal.filial || conf.empresaId;
    const vendedor = await vendedorDoPedido(conf, pedido, avisos);
    if (!vendedor) problemas.push('Sem vendedor: configure o vendedor padrão na integração');
    const setor = await setorDoPedido(conf);
    if (!setor) problemas.push('Sem setor de estoque: configure o setor dos pedidos ou os setores de estoque na integração');
    const transacao = await require('../../fiscal/tributacao/transacao_venda').codigoDoParametro(filial);
    if (situacao === 'AI' && !transacao) problemas.push('Pedido sem transação de venda: preencha a transação padrão em Empresas > Parâmetros da empresa > Vendas');
    if (!ctx.regras) ctx.regras = await pagamento.regrasDaEmpresa(conf.empresaId, { configuracao: conf });
    const hoje = (conversao.dataLoja(pedido.data) || horaLocal()).slice(0, 10);
    const pg = pagamento.calcular(pedido, ctx.regras, { hoje, pago: situacao === 'AI' });
    if (pg.pendencias.includes(pagamento.PENDENCIA_SEM_TIPO)) problemas.push(pagamento.PENDENCIA_SEM_TIPO);
    else avisos.push(...pg.pendencias);
    if (problemas.length) throw new Pendencia(problemas);

    const produtos = linhas.map((l, i) => ({
        sequencia: i + 1, produto: l.produto, quantidade: l.quantidade, unitario: l.unitario, desconto: 0, bruto: r2(l.quantidade * l.unitario), impostos: {}, padronizado: l.padronizado,
    }));
    const bloqueados = await require('../../precos').bloqueio.conferir(produtos.map((p) => p.produto));
    if (bloqueados.length) throw new Pendencia(bloqueados);

    const v = vendas();
    const codigoVenda = texto(pedido.marketplace_codigo_venda).slice(0, 50);
    const cab = {
        FILIAL: filial, VENDEDOR: vendedor, SETOR: setor, TABELA_PRECO_ID: conf.tabelaPrecoProduto || 0,
        FORMA_PAGAMENTO: pg.forma_pagamento_id || conf.formaPagamentoPadrao || 0, TRANSPORTADORA: await transportadoraDoPedido(conf, pedido, avisos),
        FRETE: conf.fretePedido || 'C', VALOR_FRETE: pg.frete, ADIC_FINANCEIRO: pg.acrescimo,
        ID_INTERNA: conversao.idPedido(pedido).slice(0, 30), COD_EXTERNO: Number(conversao.idPedido(pedido).replace(/\D/g, '').slice(0, 15)) || 0,
        SISECOMMERCE: 'S', EMPRESA_SISECOMMERCE_ID: conf.empresaId, MARKETPLACE: 'S', MARKETPLACE_INTERMEDIADOR_ID: canal.intermediador || null,
        DEPART: canal.centro || 0, ...(codigoVenda ? { PEDIDO_PARCEIRO_PRECODE: codigoVenda } : {}),
        DATA_ATUALIZACAO_INTEGRACAO: conversao.dataLoja(pedido.data),
        OBSERVACOES: v.paraLatin1(conversao.observacao(pedido)).slice(0, 60000),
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
        let imp = await g.calcularImpostos(null, { efetivo: m.cab, produtos: m.produtos, servicos: [], transaction: t, fiscal });
        if (conf.calcularIpi && tirarIpiDosPrecos(m.produtos, imp)) {
            g.ratearDesconto(m.produtos, r2(m.pagamento.desconto));
            imp = await g.calcularImpostos(null, { efetivo: m.cab, produtos: m.produtos, servicos: [], transaction: t, fiscal });
        }
        const totais = { ...g.totais(m.produtos, []), TOTAL_GERAL: r2(imp.totalGeral) };
        let parcelas = m.parcelas;
        const soma = r2(parcelas.reduce((s, p) => s + p.valor, 0));
        if (Math.abs(soma - totais.TOTAL_GERAL) > 0.05) {
            avisos.push(`Total no MaestriaTech (${totais.TOTAL_GERAL.toFixed(2).replace('.', ',')}) diferente do total da loja (${soma.toFixed(2).replace('.', ',')}): confira os impostos${conf.calcularIpi ? '' : ' (o IPI só é tirado do preço da loja com "Calcular IPI ao importar")'} e as parcelas`);
            parcelas = ajustarParcelas(parcelas, totais.TOTAL_GERAL);
        }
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
        for (const p of m.produtos) {
            if (p.padronizado) await g.atualizar('pro_orca', { PADRONIZADO: p.padronizado }, { ORCAMENTO: id, SEQUENCIA: p.sequencia }, t);
        }
        // "Separar produtos automaticamente" (SEPARAR_PRODUTOS_PEDIDO, como o desktop): quantidade separada = quantidade
        if (conf.separarProdutos) await executar(`UPDATE ${B('principal')}.pro_orca SET QTDE_SEPARADA = QUANTIDADE WHERE ORCAMENTO = :id`, { id }, t);
        await marcar(registro.ID, {
            PEDIDO_ID: id, SITUACAO: 'I', PENDENCIA: textoPendencia(avisos), MENSAGEM: avisos.join('\n') || null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
            STATUS_LOJA: pagamento.codigoStatus(pedido) || null,
        }, t);
        return id;
    });
    if (codigo < 0) return { resultado: 'sem_mudanca', pedido_id: -codigo };

    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (versao && versao.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(versao.versao).slice(0, 40) });
    const resumoLog = await gravacao().resumoParaLog(codigo).catch(() => null);
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: m.situacao === 'AI' ? 'Pedido de venda' : 'Orçamento de venda', registroId: codigo, acao: 'I', depois: resumoLog,
        descricao: `nº ${codigo} incluído pela integração SIS eCommerce (pedido ${numero} da loja)${cliente.criado ? '; cliente cadastrado' : ''}`,
    });
    // "Integrar estoque ao sincronizar pedidos" (INTEGRA_ESTOQUE_SINCRONIZAR_PED): o estoque dos produtos vai de novo à loja
    if (conf.estoqueAoImportar) {
        await require('./fila').enfileirarProdutos(conf, m.produtos.map((p) => p.produto), { estoque: true, preco: false })
            .catch((e) => console.error('[sisecommerce] estoque ao importar:', e.message));
    }
    return { resultado: 'importado', pedido_id: codigo, situacao: m.situacao, cliente_criado: cliente.criado, pendencia: textoPendencia(avisos) };
}

/** Pedido que o desktop já tinha importado (antes de a empresa passar para a web): só liga a linha a ele. */
async function adotarDoDesktop(conf, pedido, registro) {
    const [o] = await consultar(`SELECT CODIGO AS codigo FROM ${B('principal')}.cad_orca
        WHERE SISECOMMERCE = 'S' AND (EMPRESA_SISECOMMERCE_ID = :empresa OR (IFNULL(EMPRESA_SISECOMMERCE_ID, 0) = 0 AND FILIAL = :empresa))
          AND ID_INTERNA = :numero ORDER BY CODIGO DESC LIMIT 1`,
    { empresa: conf.empresaId, numero: conversao.idPedido(pedido).slice(0, 30) });
    if (!o) return null;
    const versao = await require('../../vendas/pedido_versao').calcular(Number(o.codigo)).catch(() => null);
    const v = versao && versao.versao ? String(versao.versao).slice(0, 40) : null;
    await marcar(registro.ID, {
        PEDIDO_ID: Number(o.codigo), SITUACAO: 'I', PENDENCIA: null, MENSAGEM: 'Pedido já importado pelo MaestriaTech desktop', TENTATIVAS: 0, PROXIMA_TENTATIVA: null, VERSAO_PEDIDO: v,
    });
    return { ...registro, PEDIDO_ID: Number(o.codigo), SITUACAO: 'I', VERSAO_PEDIDO: v };
}

/** Orçamento (EA) importado que aparece no status dos pedidos: vira pedido aprovado, se não foi alterado no SAX. */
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
    const pg = pagamento.calcular(pedido, ctx.regras, { hoje: (conversao.dataLoja(pedido.data) || horaLocal()).slice(0, 10), pago: true });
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
            SITUACAO: 'I', PENDENCIA: textoPendencia(pg.pendencias.filter((x) => x !== pagamento.PENDENCIA_SEM_TIPO)), STATUS_LOJA: pagamento.codigoStatus(pedido) || null,
        }, t);
        return true;
    });
    if (!ok) return marcarImportado(registro, pedido);
    const nova = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (nova && nova.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(nova.versao).slice(0, 40) });
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: 'Pedido de venda', registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES.EA, data_pedido: '' }, depois: { situacao: v.SITUACOES.AI, data_pedido: v.dataBr(quando.data) },
        descricao: `nº ${codigo} aprovado pela integração SIS eCommerce: pedido ${numero} no status dos pedidos da loja`,
    });
    return { resultado: 'aprovado', pedido_id: codigo };
}

async function marcarAviso(registro, pedido, aviso) {
    await marcar(registro.ID, { SITUACAO: 'I', PENDENCIA: textoPendencia([aviso]), MENSAGEM: aviso, STATUS_LOJA: pagamento.codigoStatus(pedido) || null });
    return { resultado: 'pendencia', pedido_id: Number(registro.PEDIDO_ID), pendencia: aviso };
}
async function marcarImportado(registro, pedido) {
    await marcar(registro.ID, { SITUACAO: 'I', STATUS_LOJA: pagamento.codigoStatus(pedido) || null });
    return { resultado: 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) };
}

/** O pedido já foi tratado com este status e não precisa de nada? (registro = linha lida antes de gravar) */
function semMudanca(registro, pedido, forcar) {
    if (!registro || forcar) return false;
    const mesmoStatus = Number(registro.STATUS_LOJA) === pagamento.codigoStatus(pedido);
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
    const situacaoLoja = pagamento.situacaoDaLoja(pedido, conf);
    try {
        if (!Number(registro.PEDIDO_ID)) registro = (await adotarDoDesktop(conf, pedido, registro)) || registro;
        if (Number(registro.PEDIDO_ID)) {
            if (situacaoLoja === 'pago') return await aprovarNoSax(conf, pedido, registro, ctx);
            return await marcarImportado(registro, pedido);
        }
        const situacao = conversao.situacaoSax(situacaoLoja);
        if (!situacao) {
            await marcar(registro.ID, {
                SITUACAO: 'P', PENDENCIA: null, PROXIMA_TENTATIVA: null, STATUS_LOJA: pagamento.codigoStatus(pedido) || null,
                MENSAGEM: `Status ${pagamento.codigoStatus(pedido) || '(sem status)'} na loja não é o dos pedidos nem o dos orçamentos da integração`,
            });
            return { resultado: 'ignorado' };
        }
        const m = await montar(conf, pedido, ctx, situacao);
        return await gravarNovo(conf, pedido, registro, m, ctx);
    } catch (erro) {
        if (!(erro instanceof Pendencia)) console.error(`[sisecommerce] pedido ${conversao.idPedido(pedido)}:`, erro && erro.message);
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
 * Lê os pedidos dos dois status (orçamentos e pedidos, como o desktop) e devolve a lista sem repetidos (o pedido que
 * aparece nos dois fica com o status dos pedidos). Erro numa página depois da primeira não perde o que foi lido.
 */
async function lerDaLoja(conf, cliente, resumo) {
    const porId = new Map();
    for (const status of [conf.statusOrcamento, conf.statusPedido].filter((s) => Number(s) > 0)) {
        const r = await cliente.listarPaginas('pedidos', { status }, 'pedidos');
        if (r.erro) resumo.mensagens.push(`Leitura dos pedidos com status ${status} interrompida na página ${r.paginas + 1}: ${r.erro.message}`);
        for (const p of r.itens) {
            const id = conversao.idPedido(p);
            if (!id) continue;
            // O desktop conferia o status_codigo de cada pedido da lista (a loja pode devolver outros)
            if (pagamento.codigoStatus(p) !== Number(status)) continue;
            porId.set(id, p);
        }
    }
    return [...porId.values()];
}

/** Importa os pedidos da loja (rotina ou "Sincronizar pedidos"). opcoes: { req, http (testes) }. */
async function importar(conf, { req = null, http = null } = {}) {
    if (!conf || !conf.ativo) throw new ErroImportacao('A integração SIS eCommerce desta empresa está desligada.');
    if (conf.processadoPor !== 'WEB') throw new ErroImportacao('Os pedidos desta empresa são importados pelo MaestriaTech desktop. Para importar pelo MaestriaTech, escolha "MaestriaTech" em "Quem processa" na tela da integração.');
    if (!conf.statusPedido && !conf.statusOrcamento) throw new ErroImportacao('Informe o código do status dos pedidos ou o dos orçamentos na tela da integração.');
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
        return resumo;
    } finally {
        emAndamento.delete(chave);
    }
}

/** Pedido avulso da loja (GET /pedidos/<id>): aceita { pedido }, { pedidos: [..] } ou o próprio objeto. */
async function lerPedido(cliente, numero) {
    const r = await cliente.chamar('GET', `pedidos/${encodeURIComponent(numero)}`);
    if (r && r.pedido && typeof r.pedido === 'object') return r.pedido;
    if (r && Array.isArray(r.pedidos)) return r.pedidos.find((p) => conversao.idPedido(p) === String(numero)) || r.pedidos[0] || null;
    return r && conversao.idPedido(r) ? r : null;
}

/** Reprocessa pedidos já lidos (linhas de pedido_sisecommerce da mesma empresa), zerando as tentativas. */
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
                console.log(`[sisecommerce] empresa ${conf.empresaId}: ${r.lidos} pedido(s) lido(s), ${r.importados} importado(s), ${r.aprovados} aprovado(s), ${r.com_erro} com erro`);
            }
        } catch (erro) {
            if (!(erro instanceof ErroImportacao)) console.error(`[sisecommerce] pedidos da empresa ${conf.empresaId}:`, erro.message);
        }
    }
}

module.exports = {
    importar, reprocessar, processarPedido, montar, resolverCliente, produtosDosItens, vendedorDoPedido, setorDoPedido, transportadoraDoPedido, canalDoPedido,
    tirarIpiDosPrecos, ajustarParcelas, semMudanca, lerDaLoja, lerPedido, rotina, Pendencia, ErroImportacao, SITUACOES, MAX_TENTATIVAS, ESPERAS_MINUTOS, MARKETPLACE, textoPendencia,
};
