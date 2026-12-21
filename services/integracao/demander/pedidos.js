const { QueryTypes } = require('sequelize');
const arquivo = require('./arquivo');

/*
 * Demander — importação dos pedidos do portal (docs/integracao_demander/). Regras do desktop (uIntegracaoDemander.pas,
 * getPedidoDemander/processarClientes/sincronizarPedidos) com as decisões de 19/12/2026:
 *
 * Leitura (cliente_http.js): arquivo com os pedidos alterados desde a última leitura − FOLGA_MINUTOS (sem leitura
 * anterior: DIAS_INICIAIS dias). Depois de ler, a data avança para a do cabeçalho do arquivo (ou a hora do início da
 * leitura) MESMO com pedido com erro (decisão 5: o desktop relia tudo enquanto um pedido falhava).
 *
 * Controle: cada pedido lido vira uma linha de principal.pedido_demander (única por empresa + número) com as linhas do
 * arquivo (LINHAS) e a assinatura delas: linhas iguais = nada mudou na Demander, o pedido não é processado de novo; o
 * "Reprocessar" e as novas tentativas releem as LINHAS guardadas, sem chamar a Demander.
 *   SITUACAO  AGUARDANDO (lido, não entra pela configuração) · IMPORTADO · COM_ERRO (não gravado; novas tentativas em
 *             5, 15, 60 e 240 min, até MAX_TENTATIVAS) · DESCARTADO (pelo usuário) · CANCELADO
 * Pedido que o DESKTOP já importou (cad_orca.DEMANDER = 'S', mesma FILIAL e COD_EXTERNO = número; o reprovado e o
 * cancelado só se não houver outro) é adotado: a linha passa a apontar para ele e nada é gravado de novo.
 *
 * Situação (decisão 7, pelo STATUS do pedido na Demander — o desktop comparava o tipo de pedido):
 *   status de orçamento + "Importar orçamentos" → EA; status de pedido + "Importar pedidos" → AI; cancelado → não entra.
 *   Já importado: faturado não muda; orçamento em aberto com status de pedido + "Atualizar orçamentos para pedidos" →
 *   aprovado (AI + status de conversão da empresa) se não foi alterado no SAX; cancelado + "Atualizar para cancelado" →
 *   cancelado se não foi faturado nem separado (senão, pendência).
 *
 * Gravação: as peças da gravação única do pedido (controllers/vendas/pedido_venda_gravacao.js `interno`) numa transação:
 * cad_orca + pro_orca + par_orca, impostos (decisão 9), códigos conferidos, auditoria. Cliente (decisão 8): pelo código
 * da Demander, senão pelo CPF/CNPJ (e recebe o código); sem cadastro, cadastrado com os dados do registro 18, sem sexo
 * fixo e sem telefone de preenchimento. Cadastro que não existe no SAX → pendência (decisão 6).
 */

const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const FOLGA_MINUTOS = 10;
const DIAS_INICIAIS = Number(process.env.DEMANDER_PEDIDOS_DIAS_INICIAIS) || 3;
const SITUACOES = { AGUARDANDO: 'Aguardando', IMPORTADO: 'Importado', COM_ERRO: 'Com erro', DESCARTADO: 'Descartado', CANCELADO: 'Cancelado' };
const CAMINHO_PARAMETROS = 'Integrações > Demander';

class Pendencia extends Error {
    constructor(mensagens) {
        const lista = Array.isArray(mensagens) ? mensagens : [mensagens];
        super(lista.join(' · '));
        this.lista = lista;
    }
}
class ErroImportacao extends Error {
    constructor(mensagem, status = 409, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const texto = (v) => String(v ?? '').trim();
const soDigitos = (v) => texto(v).replace(/[^0-9A-Za-z]/g, '').toUpperCase();
const emAndamento = new Set();

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const prefixo = () => require('../../../utils/banco_empresa').prefixo();
const gravacao = () => require('../../../controllers/vendas/pedido_venda_gravacao').interno;
const vendas = () => require('../../../controllers/vendas/pedido_venda').interno;
const auditoria = () => require('../../../utils/auditoria');
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB DEMANDER' };

const p2 = (x) => String(x).padStart(2, '0');
const formatar = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
function horaLocal(somaMin = 0) { return formatar(new Date(Date.now() + somaMin * 60000)); }
function menosMinutos(data, min) {
    const d = new Date(`${data.replace(' ', 'T')}`);
    d.setMinutes(d.getMinutes() - min);
    return formatar(d);
}
function somaDias(data, dias) {
    const d = new Date(`${String(data).slice(0, 10)}T12:00:00`);
    d.setDate(d.getDate() + (Number(dias) || 0));
    return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
}
const textoPendencia = (lista) => {
    const t = [...new Set(lista.filter(Boolean))].join(' · ');
    return t ? (t.length > 200 ? `${t.slice(0, 197)}...` : t) : null;
};
const formatarDocumento = (doc) => {
    const d = soDigitos(doc);
    if (/^\d{11}$/.test(d)) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
    if (/^[0-9A-Z]{12}\d{2}$/.test(d)) return d.replace(/(\w{2})(\w{3})(\w{3})(\w{4})(\d{2})/, '$1.$2.$3/$4-$5');
    return texto(doc);
};
/** Telefone de verdade (decisão 8: nada de "(00)0000-0000" nem de sequência repetida). */
function telefoneValido(v) {
    const d = texto(v).replace(/\D/g, '');
    if (d.length < 10 || d.length > 13) return '';
    if (/^(\d)\1+$/.test(d) || /^0+$/.test(d.slice(0, 2))) return '';
    return texto(v).slice(0, 15);
}

// ------------------------------------------------------------------------------------------------- pedido_demander

async function registroDo(empresaId, numero, transaction = null, travar = false) {
    const [l] = await consultar(`SELECT ID, EMPRESA_ID, NUMERO, IDENTIFICADOR, PEDIDO_ID, SITUACAO, ORIGEM, PENDENCIA, TENTATIVAS, VERSAO_PEDIDO, ASSINATURA,
            IF(PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW(), 'S', 'N') AS PODE_TENTAR
          FROM ${B('principal')}.pedido_demander WHERE EMPRESA_ID = :empresa AND NUMERO = :numero ${travar ? 'FOR UPDATE' : ''}`,
    { empresa: Number(empresaId), numero: Number(numero) }, transaction);
    return l || null;
}

/** Grava (ou atualiza) a linha do pedido lido. Devolve { registro, anterior } (anterior = a linha antes da leitura). */
async function registrarLeitura(conf, p, origem = 'LEITURA') {
    const anterior = await registroDo(conf.empresaId, p.numero);
    const cli = p.cliente || {};
    const repl = {
        empresa: conf.empresaId, numero: p.numero, identificador: p.identificador || null, status: p.status, cancelado: p.cancelado ? 'S' : 'N',
        data: p.emissao, nome: texto(cli.fantasia || cli.razao_social).slice(0, 100) || null, doc: (formatarDocumento(p.documento) || '').slice(0, 20) || null,
        vendedor: p.vendedor || null, total: r2(p.valor_total), linhas: p.linhas.join('\n'), assinatura: arquivo.assinatura(p.linhas), origem,
    };
    await executar(`INSERT INTO ${B('principal')}.pedido_demander (EMPRESA_ID, NUMERO, IDENTIFICADOR, STATUS_DEMANDER, CANCELADO_DEMANDER, DATA_PEDIDO_DEMANDER,
            CLIENTE_NOME, CLIENTE_DOCUMENTO, VENDEDOR_ID, VALOR_TOTAL, LINHAS, ASSINATURA, SITUACAO, ORIGEM, TENTATIVAS, DATA_CADASTRO)
        VALUES (:empresa, :numero, :identificador, :status, :cancelado, :data, :nome, :doc, :vendedor, :total, :linhas, :assinatura, 'AGUARDANDO', :origem, 0, NOW())
        ON DUPLICATE KEY UPDATE IDENTIFICADOR = VALUES(IDENTIFICADOR), STATUS_DEMANDER = VALUES(STATUS_DEMANDER), CANCELADO_DEMANDER = VALUES(CANCELADO_DEMANDER),
            DATA_PEDIDO_DEMANDER = VALUES(DATA_PEDIDO_DEMANDER), CLIENTE_NOME = IFNULL(VALUES(CLIENTE_NOME), CLIENTE_NOME),
            CLIENTE_DOCUMENTO = IFNULL(VALUES(CLIENTE_DOCUMENTO), CLIENTE_DOCUMENTO), VENDEDOR_ID = VALUES(VENDEDOR_ID), VALOR_TOTAL = VALUES(VALOR_TOTAL),
            LINHAS = VALUES(LINHAS), ASSINATURA = VALUES(ASSINATURA), DATA_ATUALIZACAO = NOW()`, repl);
    return { registro: await registroDo(conf.empresaId, p.numero), anterior };
}

async function marcar(id, campos, transaction = null) {
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${B('principal')}.pedido_demander SET ${sets.join(', ')}, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { ...campos, id }, transaction);
}

async function registrarErro(registro, erro) {
    const tentativas = Math.min(255, (Number(registro.TENTATIVAS) || 0) + 1);
    const espera = ESPERAS_MINUTOS[tentativas - 1];
    const lista = erro instanceof Pendencia ? erro.lista : [`Erro ao importar: ${erro && erro.message ? erro.message : erro}`];
    await marcar(registro.ID, {
        SITUACAO: 'COM_ERRO', PENDENCIA: textoPendencia(lista), MENSAGEM: lista.join('\n').slice(0, 5000), TENTATIVAS: tentativas,
        PROXIMA_TENTATIVA: tentativas < MAX_TENTATIVAS && espera ? horaLocal(espera) : null,
    });
    return { resultado: 'erro', pendencia: textoPendencia(lista) };
}
async function marcarAviso(registro, aviso) {
    await marcar(registro.ID, { SITUACAO: 'IMPORTADO', PENDENCIA: textoPendencia([aviso]), MENSAGEM: aviso, TENTATIVAS: 0, PROXIMA_TENTATIVA: null });
    return { resultado: 'pendencia', pedido_id: Number(registro.PEDIDO_ID), pendencia: aviso };
}
async function marcarImportado(registro) {
    await marcar(registro.ID, { SITUACAO: 'IMPORTADO', PENDENCIA: null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null });
    return { resultado: 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) };
}

// ------------------------------------------------------------------------------------------------- cliente

const ROTULOS_CLIENTE = {
    nome: 'Nome', apelido: 'Nome fantasia', doc: 'CPF/CNPJ', rg: 'RG/Inscrição estadual', email: 'E-mail', email_fiscal: 'E-mail da NF-e',
    email_c: 'E-mail de cobrança', telefone: 'Telefone comercial', celular: 'Celular', endereco: 'Endereço', numero: 'Número', complemento: 'Complemento',
    bairro: 'Bairro', cidade: 'Cidade', estado: 'UF', cep: 'CEP', demander_id: 'Código na Demander',
};

/** Município do código do arquivo: 7 dígitos = código IBGE; senão o ID da tabela de municípios (como o desktop). */
async function municipio(codigo) {
    const c = Number(codigo) || 0;
    if (!c) return null;
    const campo = String(c).length === 7 ? 'CODIGO_IBGE' : 'ID';
    const [m] = await consultar(`SELECT TRIM(NOME) AS nome, TRIM(CODIGO_IBGE) AS ibge FROM ${B('publico')}.municipios WHERE ${campo} = :c LIMIT 1`, { c: String(c) }).catch(() => []);
    return m ? { nome: m.nome, ibge: m.ibge } : null;
}

async function gravarCodigoDemander(codigoCliente, codigoDemander, anterior, req, motivo) {
    await executar(`UPDATE ${B('publico')}.cad_clie SET DEMANDER_ID = :d WHERE CODIGO = :c`, { d: codigoDemander, c: codigoCliente });
    await auditoria().registrar(reqSistema(req), {
        tabela: 'cad_clie', entidade: 'Cliente', registroId: codigoCliente, acao: 'A', rotulos: ROTULOS_CLIENTE,
        antes: { demander_id: anterior ? String(anterior) : '' }, depois: { demander_id: String(codigoDemander) },
        descricao: `código da Demander gravado pela integração (${motivo})`,
    });
}

/**
 * Cliente do pedido (decisão 8). Devolve { codigo, criado, avisos } ou lança Pendencia.
 * Pelo código da Demander; senão pelo CPF/CNPJ (sem diferenciar a formatação), que passa a ter o código; senão cadastra
 * com o registro 18 (nome, documento, e-mails, telefones válidos, endereço também como endereço de entrega).
 */
async function resolverCliente(p, req) {
    const avisos = [];
    if (p.cliente_demander > 0) {
        const [c] = await consultar(`SELECT CODIGO AS codigo FROM ${B('publico')}.cad_clie WHERE DEMANDER_ID = :d ORDER BY (IFNULL(ATIVO, 'S') <> 'N') DESC, CODIGO LIMIT 1`,
            { d: p.cliente_demander });
        if (c) return { codigo: Number(c.codigo), criado: false, avisos };
    }
    const cli = p.cliente || null;
    const doc = soDigitos(p.documento || (cli && cli.documento));
    if (doc) {
        const [c] = await consultar(`SELECT CODIGO AS codigo, DEMANDER_ID AS demander FROM ${B('publico')}.cad_clie
             WHERE UPPER(REPLACE(REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', ''), ' ', '')) = :d
             ORDER BY (IFNULL(ATIVO, 'S') <> 'N') DESC, CODIGO LIMIT 1`, { d: doc });
        if (c) {
            if (p.cliente_demander > 0 && Number(c.demander) !== p.cliente_demander) {
                await gravarCodigoDemander(Number(c.codigo), p.cliente_demander, c.demander, req, `pedido ${p.numero}`);
            }
            return { codigo: Number(c.codigo), criado: false, avisos };
        }
    }
    if (!cli) {
        throw new Pendencia(`Cliente ${formatarDocumento(p.documento) || `código ${p.cliente_demander} na Demander`} não encontrado no MaestriaTech (o arquivo não trouxe o cadastro dele): cadastre o cliente e reprocesse`);
    }
    if (!doc) throw new Pendencia(`Cliente ${cli.razao_social || cli.codigo_demander} sem CPF/CNPJ no arquivo da Demander`);
    if (!cli.endereco) throw new Pendencia(`Cliente ${cli.razao_social} sem endereço no arquivo da Demander: cadastre o cliente no MaestriaTech e reprocesse`);
    const m = await municipio(cli.cidade_codigo);
    if (!m) avisos.push(`Cliente cadastrado sem cidade (código ${cli.cidade_codigo || 'vazio'} da Demander não encontrado): complete o cadastro`);
    const tipo = ['F', 'J'].includes(cli.tipo_pessoa) ? cli.tipo_pessoa : (doc.length === 11 ? 'F' : 'J');
    const v = vendas();
    const L = (t, n) => v.paraLatin1(texto(t)).slice(0, n);
    const Cliente = require('../../../models/geral/cliente');
    const regras = await require('../../../utils/parametros_cliente').regras().catch(() => ({}));
    const endereco = {
        endereco: L(cli.endereco, 100), numero: L(cli.numero, 10), complemento: L(cli.complemento, 100), bairro: L(cli.bairro, 100),
        cidade: m ? L(m.nome, 50) : '', estado: texto(cli.uf).slice(0, 2), cep: texto(cli.cep).slice(0, 9),
    };
    const novo = {
        tipo, nome: L(cli.razao_social || cli.fantasia, 100), apelido: L(cli.fantasia || cli.razao_social, 100), doc: formatarDocumento(doc),
        rg: texto(cli.rg_ie || cli.ie_pessoa_fisica).slice(0, 20) || (tipo === 'J' ? 'ISENTO' : ''),
        email: texto(cli.email).slice(0, 200), email_fiscal: texto(cli.email_nfe), email_c: texto(cli.email_financeiro),
        telefone: telefoneValido(cli.telefone), celular: telefoneValido(cli.telefone2),
        ...endereco, codigo_ibge: m ? m.ibge : '', pais: '1058',
        endereco_e: endereco.endereco, numero_e: endereco.numero, complemento_e: endereco.complemento, bairro_e: endereco.bairro,
        cidade_e: endereco.cidade, estado_e: endereco.estado, cep_e: endereco.cep, codigo_ibge_e: m ? m.ibge : '', pais_e: '1058',
        ativo: 'S', consumidor_final: tipo === 'F' ? 'S' : (regras.consumidor_final_padrao ? 'S' : 'N'), indicador_presenca: 1,
        observacoes: '', obs_bancaria: '', obs_comercial1: '', obs_comercial2: '', obs_comercial3: '', obs_pessoal: '', subregioes: [], contatos: [],
    };
    const atributos = (Cliente && Cliente.rawAttributes) || {};
    for (const k of Object.keys(novo)) if (!['subregioes', 'contatos'].includes(k) && Object.keys(atributos).length && !atributos[k]) delete novo[k];
    for (const [nome, attr] of Object.entries(atributos)) {
        if (nome === 'codigo' || attr.allowNull !== false || novo[nome] !== undefined) continue;
        novo[nome] = /INT|DECIMAL|FLOAT|DOUBLE/.test(String(attr.type && attr.type.key)) ? 0 : '';
    }
    const criado = await require('../../geral/cliente').create(novo);
    const codigo = Number(criado && criado.codigo);
    if (p.cliente_demander > 0) await executar(`UPDATE ${B('publico')}.cad_clie SET DEMANDER_ID = :d WHERE CODIGO = :c`, { d: p.cliente_demander, c: codigo });
    await auditoria().registrar(reqSistema(req), {
        tabela: 'cad_clie', entidade: 'Cliente', registroId: codigo, acao: 'I', antes: null, rotulos: ROTULOS_CLIENTE,
        depois: { ...Object.fromEntries(Object.keys(ROTULOS_CLIENTE).filter((k) => novo[k] !== undefined).map((k) => [k, novo[k]])), demander_id: String(p.cliente_demander || '') },
        descricao: `${novo.apelido || novo.nome}: cadastrado pelo pedido ${p.numero} da Demander`,
    });
    return { codigo, criado: true, avisos };
}

// ------------------------------------------------------------------------------------------------- montagem

async function existe(sql, codigo) {
    if (!(Number(codigo) > 0)) return false;
    const [l] = await consultar(sql, { c: Number(codigo) });
    return !!l;
}

/** Status do pedido no SAX: o do tipo de pedido (demander_tipo_pedido), senão o padrão dos parâmetros. */
async function statusDoTipo(conf, tipo) {
    if (tipo > 0 && conf.id) {
        const [s] = await consultar(`SELECT STATUS_PEDIDO_ID AS s FROM ${B('principal')}.demander_tipo_pedido WHERE INTEGRACAO_DEMANDER_ID = :i AND TIPO_PEDIDO_ID = :t LIMIT 1`,
            { i: conf.id, t: tipo });
        if (s && Number(s.s) > 0) return Number(s.s);
    }
    return Number(conf.statusPedido) || 0;
}

/** Endereço do pedido: o de entrega do cliente, senão o principal (como o desktop). */
async function enderecoDoPedido(cliente) {
    const [c] = await consultar(`SELECT TRIM(ENDERECO) e, TRIM(NUMERO) n, TRIM(COMPLEMENTO) c, TRIM(BAIRRO) b, TRIM(CIDADE) m, TRIM(ESTADO) u, TRIM(CEP) cep, COD_CIDADE_IBGE ibge,
            TRIM(ENDERECO_E) ee, TRIM(NUMERO_E) ne, TRIM(COMPLEMENTO_E) ce, TRIM(BAIRRO_E) be, TRIM(CIDADE_E) me, TRIM(ESTADO_E) ue, TRIM(CEP_E) cepe, COD_CIDADE_IBGE_ENT ibgee,
            TRANSPORTADORA transportadora, TRIM(COALESCE(NULLIF(APELIDO, ''), NOME)) nome
          FROM ${B('publico')}.cad_clie WHERE CODIGO = :c`, { c: cliente });
    if (!c) return null;
    const entrega = !!c.ee;
    return {
        nome: c.nome, transportadora: Number(c.transportadora) || 0,
        ENDERECO_CLI: (entrega ? c.ee : c.e) || '', NUMERO_CLI: (entrega ? c.ne : c.n) || '', COMPLEMENTO_CLI: (entrega ? c.ce : c.c) || '',
        BAIRRO_CLI: (entrega ? c.be : c.b) || '', CIDADE_CLI: (entrega ? c.me : c.m) || '', ESTADO_CLI: (entrega ? c.ue : c.u) || '',
        CEP_CLI: (entrega ? c.cepe : c.cep) || '', CODIGO_IBGE_CLI: String((entrega ? c.ibgee : c.ibge) || '') === '0' ? '' : String((entrega ? c.ibgee : c.ibge) || ''),
    };
}

/** Observações nos campos escolhidos (OBSERVACAO_1, OBSERVACAO_2, COMPLEMENTO ou NAO_IMPORTAR). */
function observacoes(conf, p) {
    const r = { OBSERVACOES: [], OBSERVACOES2: [], COMPLEMENTO: [] };
    const destino = { OBSERVACAO_1: 'OBSERVACOES', OBSERVACAO_2: 'OBSERVACOES2', COMPLEMENTO: 'COMPLEMENTO' };
    for (const [opcao, valor] of [[conf.observacaoInterna, p.observacao_interna], [conf.observacaoCliente, p.observacao_cliente], [conf.observacaoIntegracao, p.observacao_integracao]]) {
        if (destino[opcao] && texto(valor)) r[destino[opcao]].push(texto(valor));
    }
    return { OBSERVACOES: r.OBSERVACOES.join(' '), OBSERVACOES2: r.OBSERVACOES2.join(' '), COMPLEMENTO: r.COMPLEMENTO.join(' ').slice(0, 255) };
}

/** Itens → produtos (como o desktop: com desconto, o unitário é o sem desconto e o desconto é a diferença × quantidade). */
function itensDoPedido(p, tabela) {
    return p.itens.map((it, i) => {
        const comDesconto = it.unitario_sem_desconto > 0 && it.unitario_com_desconto < it.unitario_sem_desconto;
        const unitario = comDesconto ? it.unitario_sem_desconto : it.unitario_com_desconto;
        const precoTabela = comDesconto ? (it.unitario_lista || it.unitario_sem_desconto) : it.unitario_com_desconto;
        const desconto = comDesconto && it.unitario_com_desconto > 0 ? r2(Math.max(0, (it.unitario_sem_desconto - it.unitario_com_desconto) * it.quantidade)) : 0;
        return {
            sequencia: i + 1, produto: Number(it.produto) || 0, codigoArquivo: it.produto, quantidade: it.quantidade, unitario, desconto,
            bruto: r2(it.quantidade * unitario), impostos: {}, tabela, preco: { preco_tabela: precoTabela },
            posterior: { COMPLEMENTO: texto(it.observacao).slice(0, 255), FRETE: r2(it.frete), OUTRAS_DESP: r2(it.taxa_adicional) },
        };
    });
}

/** Parcelas pela forma de pagamento (decisão 9: a partir da data do pedido; a 1ª leva a diferença do arredondamento). */
function parcelasDaForma(forma, total, dataBase, tipoReceb) {
    const q = Math.max(1, Number(forma.parcelas) || 1);
    const base = Math.round((total / q) * 100) / 100;
    const lista = [];
    let venc = somaDias(dataBase, forma.diasEntrada);
    for (let i = 1; i <= q; i += 1) {
        if (i > 1) venc = somaDias(venc, forma.intervalo);
        lista.push({ parcela: i, valor: i === 1 ? r2(total - base * (q - 1)) : base, vencimento: venc, tipo_receb: tipoReceb });
    }
    return lista;
}

/** Tudo o que o pedido precisa antes de gravar (só o cliente pode ser cadastrado aqui). Pendências → Pendencia. */
async function montar(conf, p, situacao, req) {
    const problemas = [];
    const avisos = [];
    const P = B('publico');
    if (!p.itens.length) problemas.push('Pedido sem produtos');
    if (!conf.setorEstoque) problemas.push(`Sem setor de estoque: escolha o setor de estoque padrão em ${CAMINHO_PARAMETROS}`);
    if (!(await existe(`SELECT 1 x FROM ${P}.cad_vend WHERE CODIGO = :c`, p.vendedor))) problemas.push(`Vendedor ${p.vendedor || '(vazio)'} não encontrado no MaestriaTech`);
    if (!(await existe(`SELECT 1 x FROM ${P}.cad_fpgt WHERE CODIGO = :c`, p.condicao_pagamento))) problemas.push(`Condição de pagamento ${p.condicao_pagamento || '(vazia)'} não encontrada no MaestriaTech (forma de pagamento)`);
    if (!(await existe(`SELECT 1 x FROM ${B('financeiro')}.tip_rece WHERE CODIGO = :c`, p.forma_pagamento))) problemas.push(`Forma de pagamento ${p.forma_pagamento || '(vazia)'} não encontrada no MaestriaTech (tipo de recebimento)`);
    let tabela = (await existe(`SELECT 1 x FROM ${P}.tab_precos WHERE CODIGO = :c`, p.lista_preco)) ? Number(p.lista_preco) : 0;
    if (!tabela) tabela = Number(conf.tabelaPrecoPadrao) || 0;
    if (!tabela) problemas.push(`Tabela de preços "${p.lista_preco || '(vazia)'}" não encontrada no MaestriaTech e sem tabela padrão em ${CAMINHO_PARAMETROS}`);
    const tipo = Number(p.tipo_pedido) || Number(conf.tipoPedidoPadrao) || 0;
    if (tipo && !(await existe(`SELECT 1 x FROM ${P}.tipos_pedidos WHERE CODIGO = :c`, tipo))) problemas.push(`Tipo de pedido ${tipo} não encontrado no MaestriaTech`);
    const produtos = itensDoPedido(p, tabela);
    const codigos = [...new Set(produtos.map((x) => x.produto).filter((x) => x > 0))];
    const achados = codigos.length ? new Set((await consultar(`SELECT CODIGO c FROM ${P}.cad_prod WHERE CODIGO IN (:codigos)`, { codigos })).map((x) => Number(x.c))) : new Set();
    const faltam = [...new Set(produtos.filter((x) => !achados.has(x.produto)).map((x) => x.codigoArquivo || '(vazio)'))];
    if (faltam.length) problemas.push(`Produto${faltam.length > 1 ? 's' : ''} não encontrado${faltam.length > 1 ? 's' : ''} no MaestriaTech: ${faltam.join(', ')}`);
    if (!conf.transportadoraDoCliente && texto(p.transportadora) && !(await existe(`SELECT 1 x FROM ${P}.cad_forn WHERE CODIGO = :c`, p.transportadora))) {
        problemas.push(`Transportadora ${p.transportadora} da Demander não encontrada no MaestriaTech`);
    }
    const transacao = await require('../../fiscal/tributacao/transacao_venda').codigoDoParametro(conf.empresaId);
    if (situacao === 'AI' && !transacao) problemas.push('Pedido sem transação de venda: preencha a transação padrão em Empresas > Parâmetros da empresa > Vendas');
    if (problemas.length) throw new Pendencia(problemas);

    // Cliente por último: só é cadastrado quando o resto do pedido está em ordem
    const cliente = await resolverCliente(p, req);
    avisos.push(...cliente.avisos);
    const end = await enderecoDoPedido(cliente.codigo);
    if (!end || !end.ENDERECO_CLI) throw new Pendencia(`O cliente ${end ? end.nome : cliente.codigo} não tem endereço cadastrado no MaestriaTech: complete o cadastro e reprocesse`);
    let transportadora = 0;
    if (conf.transportadoraDoCliente) {
        transportadora = end.transportadora;
        if (!transportadora) throw new Pendencia(`O cliente ${end.nome} não tem transportadora vinculada: vincule no cadastro do cliente ou desmarque "Usar a transportadora do cliente" em ${CAMINHO_PARAMETROS}`);
    } else transportadora = Number(p.transportadora) || 0;

    const bloqueados = await require('../../precos').bloqueio.conferir(produtos.map((x) => x.produto));
    if (bloqueados.length) throw new Pendencia(bloqueados);
    if (produtos.reduce((s, x) => s + x.desconto, 0) < 0.005 && p.valor_desconto > 0) gravacao().ratearDesconto(produtos, r2(p.valor_desconto));

    const [fp] = await consultar(`SELECT NUM_PARCELAS AS parcelas, DIAS_ENTRADA AS diasEntrada, INTERVALO AS intervalo FROM ${P}.cad_fpgt WHERE CODIGO = :c`, { c: Number(p.condicao_pagamento) });
    const v = vendas();
    const obs = observacoes(conf, p);
    const emissao = p.emissao || horaLocal();
    const cab = {
        FILIAL: conf.empresaId, CLIENTE: cliente.codigo, VENDEDOR: p.vendedor, SETOR: conf.setorEstoque, TABELA_PRECO_ID: tabela,
        FORMA_PAGAMENTO: Number(p.condicao_pagamento), TRANSPORTADORA: transportadora, TIPO_PEDIDO: tipo, STATUS: await statusDoTipo(conf, tipo),
        DEPART: Number(conf.centroCusto) || 0, VALOR_FRETE: r2(p.valor_frete), OUTRAS_DESPESAS: r2(p.despesas_acessorias),
        PESO_BRUTO: r2(p.peso_bruto), PESO_LIQUIDO: r2(p.peso_liquido),
        ...(p.previsao_entrega ? { PREVISAO_ENTREGA: p.previsao_entrega.slice(0, 10) } : {}),
        DEMANDER: 'S', DEMANDER_ID: String(p.identificador || '').slice(0, 20), COD_EXTERNO: p.numero, ID_INTERNA: String(p.numero).slice(0, 30), MARKETPLACE: 'N',
        OBSERVACOES: v.paraLatin1(obs.OBSERVACOES), OBSERVACOES2: v.paraLatin1(obs.OBSERVACOES2), COMPLEMENTO: v.paraLatin1(obs.COMPLEMENTO),
        ENDERECO_CLI: end.ENDERECO_CLI, NUMERO_CLI: end.NUMERO_CLI, COMPLEMENTO_CLI: end.COMPLEMENTO_CLI, BAIRRO_CLI: end.BAIRRO_CLI,
        CIDADE_CLI: end.CIDADE_CLI, ESTADO_CLI: end.ESTADO_CLI, CEP_CLI: end.CEP_CLI, CODIGO_IBGE_CLI: end.CODIGO_IBGE_CLI,
    };
    for (const it of produtos) {
        it.posterior.COMPLEMENTO = v.paraLatin1(it.posterior.COMPLEMENTO);
        if (conf.separarAutomaticamente) it.posterior.QTDE_SEPARADA = it.quantidade;
    }
    return {
        situacao, cab, produtos, avisos, transacao, emissao, cliente,
        forma: { parcelas: fp ? fp.parcelas : 1, diasEntrada: fp ? fp.diasEntrada : 0, intervalo: fp ? fp.intervalo : 0 }, tipoReceb: Number(p.forma_pagamento),
    };
}

// ------------------------------------------------------------------------------------------------- gravação

async function gravarNovo(conf, p, registro, m, ctx) {
    const g = gravacao();
    const v = vendas();
    const quando = v.agora();
    const dataCad = m.emissao.slice(0, 10);
    const horaCad = m.emissao.slice(11, 19) || quando.hora;
    await require('../../../controllers/vendas/pedido_venda_parametros').preencherPadroes({}, { cab: m.cab, parcelas: [], os: false, dataCadastro: dataCad, paraLatin1: v.paraLatin1 });
    const erros = [];
    await g.validarCodigos(m.cab, m.produtos, [], [{ tipo_receb: m.tipoReceb }], erros, true);
    if (erros.length) throw new Pendencia(erros);
    const avisos = [...m.avisos];
    const usuario = Number(ctx.req && ctx.req.userId) || 0;

    const codigo = await db().transaction(async (t) => {
        const atual = await registroDo(conf.empresaId, p.numero, t, true);
        if (atual && Number(atual.PEDIDO_ID)) return -Number(atual.PEDIDO_ID);
        const imp = await g.calcularImpostos(null, {
            efetivo: m.cab, produtos: m.produtos, servicos: [], transaction: t,
            fiscal: { transacao: m.transacao, presenca: { nfe: 1 }, consumidor: null },
        });
        const totais = { ...g.totais(m.produtos, []), TOTAL_GERAL: r2(imp.totalGeral) };
        if (Math.abs(totais.TOTAL_GERAL - r2(p.valor_total)) > 0.05 && p.valor_total > 0) {
            avisos.push(`Total no MaestriaTech (${totais.TOTAL_GERAL.toFixed(2).replace('.', ',')}) diferente do total na Demander (${r2(p.valor_total).toFixed(2).replace('.', ',')}): confira os impostos e as parcelas`);
        }
        const parcelas = parcelasDaForma(m.forma, totais.TOTAL_GERAL, dataCad, m.tipoReceb);
        const aprovado = m.situacao === 'AI';
        const id = await g.inserir('cad_orca', {
            TIPO: '1', SITUACAO: m.situacao, DATA_CADASTRO: dataCad, HORA_CADASTRO: horaCad,
            ...(aprovado ? { DATA_PEDIDO: quando.data, HORA_PEDIDO: quando.hora, DATA_APROV: quando.data, HORA_APROV: quando.hora } : {}),
            // Sem usuário (rotina agendada, pronta entrega de parâmetro sem colaborador): o vendedor do pedido — a FK
            // FK_MOVIMENTACAO_USUARIO recusa 0 e o gatilho TRI_GERENCIA_STATUS_INSERT copia o usuário para cad_orca_status
            LIG_ID_USUARIO: usuario || Number(m.cab.VENDEDOR) || null, TABELA: 'P', QTDE_PARCELAS: parcelas.length,
            ...m.cab, ...totais, ...imp.cabecalho, TRANSACAO: m.transacao || 0,
        }, t);
        const errosT = [];
        await g.gravarProdutos(id, m.produtos, m.cab.TABELA_PRECO_ID, t, errosT);
        await g.gravarParcelas(id, parcelas, t, errosT);
        if (errosT.length) throw new Pendencia(errosT);
        await g.gravarImpostosItens(id, imp, t);
        // Campos do item que a gravação única não grava (observação, frete, taxa adicional e a separação automática)
        for (const it of m.produtos) await g.atualizar('pro_orca', it.posterior, { ORCAMENTO: id, SEQUENCIA: it.sequencia }, t);
        await marcar(registro.ID, {
            PEDIDO_ID: id, SITUACAO: 'IMPORTADO', PENDENCIA: textoPendencia(avisos), MENSAGEM: avisos.join('\n') || null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
        }, t);
        return id;
    });
    if (codigo < 0) return { resultado: 'sem_mudanca', pedido_id: -codigo };

    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (versao && versao.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(versao.versao).slice(0, 40) });
    const resumoLog = await g.resumoParaLog(codigo).catch(() => null);
    await auditoria().registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: m.situacao === 'AI' ? 'Pedido de venda' : 'Orçamento de venda', registroId: codigo, acao: 'I', depois: resumoLog,
        descricao: `nº ${codigo} incluído pela integração Demander (pedido ${p.numero} da Demander)${m.cliente.criado ? '; cliente cadastrado' : ''}`,
    });
    return { resultado: 'importado', pedido_id: codigo, situacao: m.situacao, cliente_criado: m.cliente.criado, pendencia: textoPendencia(avisos) };
}

/** Pedido que o desktop já tinha importado (antes de a empresa passar para a web): só liga a linha a ele. */
async function adotarDoDesktop(conf, p, registro) {
    const [o] = await consultar(`SELECT CODIGO AS codigo FROM ${B('principal')}.cad_orca
        WHERE DEMANDER = 'S' AND FILIAL = :empresa AND COD_EXTERNO = :numero
        ORDER BY (SITUACAO IN ('RE', 'CA')), CODIGO DESC LIMIT 1`, { empresa: conf.empresaId, numero: p.numero });
    if (!o) return null;
    const versao = await require('../../vendas/pedido_versao').calcular(Number(o.codigo)).catch(() => null);
    const campos = { PEDIDO_ID: Number(o.codigo), SITUACAO: 'IMPORTADO', PENDENCIA: null, MENSAGEM: 'Pedido já importado pelo MaestriaTech desktop', TENTATIVAS: 0, PROXIMA_TENTATIVA: null };
    if (versao && versao.versao) campos.VERSAO_PEDIDO = String(versao.versao).slice(0, 40);
    await marcar(registro.ID, campos);
    return { ...registro, ...campos };
}

/** Orçamento (EA) importado que virou pedido na Demander: aprovado no SAX, se não foi alterado depois da importação. */
async function aprovarNoSax(conf, registro, p, ctx) {
    const v = vendas();
    const codigo = Number(registro.PEDIDO_ID);
    const r = await v.registroParaAcao(codigo);
    if (!r) return marcarAviso(registro, `Virou pedido na Demander, mas o orçamento ${codigo} não existe mais no MaestriaTech`);
    if (r.situacao !== 'EA') return marcarImportado(registro);
    if (!conf.orcamentoParaPedido) {
        return marcarAviso(registro, `Virou pedido na Demander: finalize o orçamento ${codigo} no MaestriaTech (a opção "Atualizar orçamentos para pedidos" está desligada)`);
    }
    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (!versao || !registro.VERSAO_PEDIDO || versao.versao !== registro.VERSAO_PEDIDO) {
        return marcarAviso(registro, `Virou pedido na Demander, mas o orçamento ${codigo} foi alterado no MaestriaTech depois da importação: finalize-o pela tela de Orçamentos`);
    }
    const [emp] = await consultar(`SELECT STATUS_PEDIDO_ORCAMENTO_PEDIDO AS s FROM ${B('principal')}.empresas WHERE FILIAL = :f`, { f: conf.empresaId }).catch(() => []);
    const statusConversao = emp ? Number(emp.s) || 0 : 0;
    const quando = v.agora();
    const ok = await db().transaction(async (t) => {
        const atual = await v.registroParaAcao(codigo, t);
        if (!atual || atual.situacao !== 'EA') return false;
        await v.executar(`UPDATE ${B('principal')}.cad_orca SET SITUACAO = 'AI', DATA_PEDIDO = :data, HORA_PEDIDO = :hora, DATA_APROV = :data, HORA_APROV = :hora
            ${statusConversao ? ', STATUS = :status' : ''} WHERE CODIGO = :codigo AND SITUACAO = 'EA'`, { data: quando.data, hora: quando.hora, codigo, status: statusConversao }, t);
        await marcar(registro.ID, { SITUACAO: 'IMPORTADO', PENDENCIA: null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null }, t);
        return true;
    });
    if (!ok) return marcarImportado(registro);
    const nova = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (nova && nova.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(nova.versao).slice(0, 40) });
    await auditoria().registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: 'Pedido de venda', registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES.EA, data_pedido: '' }, depois: { situacao: v.SITUACOES.AI, data_pedido: v.dataBr(quando.data) },
        descricao: `nº ${codigo} finalizado pela integração Demander: pedido ${p.numero} confirmado na Demander`,
    });
    return { resultado: 'aprovado', pedido_id: codigo };
}

/** Cancelado na Demander: cancela no SAX o que não foi faturado nem separado; senão, pendência. */
async function cancelarNoSax(conf, registro, p, ctx) {
    const v = vendas();
    const codigo = Number(registro.PEDIDO_ID);
    if (!conf.pedidoParaCancelado) return marcarAviso(registro, `Cancelado na Demander: cancele o pedido ${codigo} no MaestriaTech (a opção "Atualizar pedidos para cancelado" está desligada)`);
    const quando = v.agora();
    const r = await db().transaction(async (t) => {
        const atual = await v.registroParaAcao(codigo, t);
        if (!atual) return { aviso: `Cancelado na Demander, mas o pedido ${codigo} não existe mais no MaestriaTech` };
        if (['CA', 'RE'].includes(atual.situacao)) return { ja: true };
        if (!['EA', 'AI', 'AP'].includes(atual.situacao) || Number(atual.faturado) > 0) {
            return { aviso: `Cancelado na Demander, mas o pedido ${codigo} já foi faturado no MaestriaTech: cancele ou devolva a nota fiscal e cancele o pedido` };
        }
        if ((atual.separacao && atual.separacao !== 'N') || Number(atual.separado) > 0) {
            return { aviso: `Cancelado na Demander, mas o pedido ${codigo} já teve produtos separados no MaestriaTech: estorne a separação e cancele o pedido` };
        }
        await v.executar(`UPDATE ${B('principal')}.cad_orca SET SITUACAO = 'CA', DATA_CANCELAMENTO = :data WHERE CODIGO = :codigo AND SITUACAO IN ('EA', 'AI', 'AP')`,
            { data: quando.data, codigo }, t);
        await v.gravarObservacao(codigo, Number(ctx.req && ctx.req.userId) || 0, `Motivo do cancelamento : pedido ${p.numero} cancelado na Demander`, quando, t);
        await marcar(registro.ID, { SITUACAO: 'CANCELADO', PENDENCIA: null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null }, t);
        return { cancelado: true, antes: atual };
    });
    if (r.aviso) return marcarAviso(registro, r.aviso);
    if (r.ja) {
        await marcar(registro.ID, { SITUACAO: 'CANCELADO', PENDENCIA: null });
        return { resultado: 'sem_mudanca', pedido_id: codigo };
    }
    await auditoria().registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: v.entidade(r.antes), registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES[r.antes.situacao], motivo: '' },
        depois: { situacao: v.SITUACOES.CA, data_cancelamento: v.dataBr(quando.data), motivo: `Pedido ${p.numero} cancelado na Demander` },
        descricao: `nº ${codigo} cancelado pela integração Demander (cancelado na Demander)`,
    });
    return { resultado: 'cancelado', pedido_id: codigo };
}

/**
 * Etapa 3: o pedido que entrou (ou foi aprovado) como pedido aprovado é faturado pela linha de "Faturamento por empresa"
 * (services/integracao/demander/faturamento.js). Com pendência da importação, não fatura sozinho: o usuário confere e
 * usa "Faturar agora". Erro no faturamento não desfaz a importação.
 */
async function faturarDepois(conf, registroId, r, ctx) {
    const virouPedido = (r.resultado === 'importado' && r.situacao === 'AI') || r.resultado === 'aprovado';
    if (!virouPedido) return r;
    const faturamento = require('./faturamento');
    try {
        if (!(await faturamento.linhaDaEmpresa(conf))) return r;
        if (r.pendencia) {
            const mensagem = `Não faturado automaticamente: confira a pendência da importação (${r.pendencia}) e use "Faturar agora".`;
            await executar(`UPDATE ${B('principal')}.pedido_demander SET FATURAMENTO = 'ERRO_FATURAMENTO', FATURAMENTO_MENSAGEM = :m, DATA_FATURAMENTO = NOW()
                WHERE ID = :id AND NOTA_ID IS NULL`, { m: mensagem, id: registroId });
            return { ...r, faturamento: { resultado: 'erro_faturamento', mensagem } };
        }
        return { ...r, faturamento: await faturamento.faturar(conf, registroId, { req: ctx.req || null, automatico: true }) };
    } catch (erro) {
        console.error(`[demander] faturamento do registro ${registroId}:`, erro && erro.message);
        return { ...r, faturamento: { resultado: 'erro_faturamento', mensagem: erro && erro.message } };
    }
}

/** Qual situação o pedido novo teria no SAX: 'EA', 'AI' ou null (não entra pela configuração), com o motivo. */
function situacaoNova(conf, p) {
    const ehOrcamento = conf.statusOrcamentoDemander !== null && p.status === conf.statusOrcamentoDemander;
    const ehPedido = conf.statusPedidoDemander !== null && p.status === conf.statusPedidoDemander;
    if (ehOrcamento && conf.importarOrcamentos) return { situacao: 'EA' };
    if (ehPedido && conf.importarPedidos) return { situacao: 'AI' };
    if (ehOrcamento) return { situacao: null, motivo: 'Status de orçamento na Demander, mas "Importar orçamentos" está desligado' };
    if (ehPedido) return { situacao: null, motivo: 'Status de pedido na Demander, mas "Importar pedidos" está desligado (só entra o orçamento importado antes, que é finalizado)' };
    return { situacao: null, motivo: `Status ${p.status} da Demander não é importado (os parâmetros importam o status ${conf.statusOrcamentoDemander ?? '—'} como orçamento e o ${conf.statusPedidoDemander ?? '—'} como pedido)` };
}

/**
 * Um pedido do arquivo (arquivo.ler: com itens, cliente e linhas). ctx: { req, forcar, origem }.
 * Devolve { resultado: importado | aprovado | cancelado | pendencia | erro | sem_mudanca | ignorado, ... }.
 */
async function processarPedido(conf, p, ctx = {}) {
    if (!(p.numero > 0)) return { resultado: 'ignorado' };
    const { registro: lido, anterior } = await registrarLeitura(conf, p, ctx.origem || 'LEITURA');
    let registro = lido;
    const mesma = anterior && anterior.ASSINATURA === registro.ASSINATURA;
    if (!ctx.forcar && mesma && ['IMPORTADO', 'CANCELADO', 'DESCARTADO', 'AGUARDANDO'].includes(anterior.SITUACAO)) {
        return { resultado: 'sem_mudanca', pedido_id: Number(registro.PEDIDO_ID) || null };
    }
    if (!ctx.forcar && registro.SITUACAO === 'DESCARTADO') return { resultado: 'ignorado' };
    if (!ctx.forcar && mesma && anterior.SITUACAO === 'COM_ERRO' && anterior.PODE_TENTAR !== 'S') return { resultado: 'sem_mudanca', pedido_id: null };
    try {
        if (!Number(registro.PEDIDO_ID)) registro = (await adotarDoDesktop(conf, p, registro)) || registro;
        const ehPedido = conf.statusPedidoDemander !== null && p.status === conf.statusPedidoDemander;
        if (Number(registro.PEDIDO_ID)) {
            if (p.cancelado) return await cancelarNoSax(conf, registro, p, ctx);
            if (ehPedido) return await faturarDepois(conf, registro.ID, await aprovarNoSax(conf, registro, p, ctx), ctx);
            return await marcarImportado(registro);
        }
        if (p.cancelado) {
            await marcar(registro.ID, { SITUACAO: 'CANCELADO', PENDENCIA: null, PROXIMA_TENTATIVA: null, MENSAGEM: 'Cancelado na Demander antes de entrar no MaestriaTech' });
            return { resultado: 'cancelado', pedido_id: null };
        }
        const { situacao, motivo } = situacaoNova(conf, p);
        if (!situacao) {
            await marcar(registro.ID, { SITUACAO: 'AGUARDANDO', PENDENCIA: null, PROXIMA_TENTATIVA: null, MENSAGEM: motivo });
            return { resultado: 'ignorado' };
        }
        const m = await montar(conf, p, situacao, ctx.req);
        return await faturarDepois(conf, registro.ID, await gravarNovo(conf, p, registro, m, ctx), ctx);
    } catch (erro) {
        if (!(erro instanceof Pendencia)) console.error(`[demander] pedido ${p.numero}:`, erro && erro.message);
        const lista = erro && Array.isArray(erro.erros) ? erro.erros : null;
        const e = lista ? new Pendencia(lista) : erro;
        registro = (await registroDo(conf.empresaId, p.numero)) || registro;
        if (Number(registro.PEDIDO_ID)) return marcarAviso(registro, e instanceof Pendencia ? e.message : `Erro: ${e.message}`);
        return registrarErro(registro, e);
    }
}

// ------------------------------------------------------------------------------------------------- importação

async function gravarUltimaLeitura(conf, data) {
    await executar(`UPDATE ${B('principal')}.integracao_demander SET DATA_ULTIMA_INTEGRACAO = :data WHERE EMPRESA_ID = :empresa`, { data, empresa: conf.empresaId });
}

function novoResumo() {
    return { lidos: 0, importados: 0, aprovados: 0, cancelados: 0, com_pendencia: 0, com_erro: 0, sem_mudanca: 0, ignorados: 0, faturados: 0, nao_faturados: 0, mensagens: [] };
}
function contar(resumo, r, numero) {
    resumo.lidos += 1;
    const chave = { importado: 'importados', aprovado: 'aprovados', cancelado: 'cancelados', pendencia: 'com_pendencia', erro: 'com_erro', sem_mudanca: 'sem_mudanca', ignorado: 'ignorados' }[r.resultado];
    if (chave) resumo[chave] += 1;
    if (r.resultado === 'importado' && r.pendencia) resumo.com_pendencia += 1;
    if ((r.resultado === 'erro' || r.resultado === 'pendencia') && resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${numero}: ${r.pendencia}`);
    const f = r.faturamento && r.faturamento.resultado;
    if (['faturado', 'transmitido', 'transmissao_pendente', 'erro_transmissao'].includes(f)) resumo.faturados += 1;
    if (['erro_faturamento', 'erro_transmissao'].includes(f)) {
        if (f === 'erro_faturamento') resumo.nao_faturados += 1;
        if (resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${numero}: ${r.faturamento.mensagem}`);
    }
}

/** Processa o conteúdo de um arquivo (lido da Demander ou enviado por ela). Devolve o resumo e o cabeçalho. */
async function processarArquivo(conf, conteudo, ctx = {}) {
    const lido = arquivo.ler(conteudo);
    const resumo = novoResumo();
    for (const p of lido.pedidos) contar(resumo, await processarPedido(conf, p, ctx), p.numero);
    return { resumo, cabecalho: lido.cabecalho };
}

/** Novas tentativas dos pedidos com erro, relendo as linhas guardadas (sem chamar a Demander). */
async function novasTentativas(conf, resumo, ctx) {
    const repetir = await consultar(`SELECT ID, NUMERO, LINHAS FROM ${B('principal')}.pedido_demander
        WHERE EMPRESA_ID = :empresa AND SITUACAO = 'COM_ERRO' AND TENTATIVAS < :max AND PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW()
        ORDER BY PROXIMA_TENTATIVA LIMIT 50`, { empresa: conf.empresaId, max: MAX_TENTATIVAS });
    for (const reg of repetir) {
        const p = arquivo.ler(reg.LINHAS || '', { semCabecalho: true }).pedidos[0];
        if (p) contar(resumo, await processarPedido(conf, p, { ...ctx, forcar: true }), reg.NUMERO);
    }
}

function conferirConfiguracao(conf) {
    if (!conf || !conf.ativo) throw new ErroImportacao('A integração Demander desta empresa está desligada.');
    if (conf.processadoPor !== 'WEB') {
        throw new ErroImportacao('Os pedidos desta empresa são importados pelo MaestriaTech desktop. Para importar pelo MaestriaTech, escolha "MaestriaTech" em "Quem processa" na tela da integração.');
    }
    if (!conf.importarOrcamentos && !conf.importarPedidos && !conf.orcamentoParaPedido) {
        throw new ErroImportacao('Nenhuma opção de importação está marcada (orçamentos, pedidos ou atualizar orçamentos para pedidos) na tela da integração.');
    }
    if (conf.statusOrcamentoDemander === null && conf.statusPedidoDemander === null) {
        throw new ErroImportacao('Informe na tela da integração o código do status de orçamento e/ou de pedido na Demander.');
    }
}

/** Lê a Demander e importa (rotina ou "Sincronizar agora"). opcoes: { req, http (testes), agora, origem }. */
async function importar(conf, { req = null, http = null, agora = null, origem = 'pedidos' } = {}) {
    conferirConfiguracao(conf);
    const chave = `${prefixo()}:${conf.empresaId}`;
    if (emAndamento.has(chave)) throw new ErroImportacao('A importação de pedidos desta empresa já está em andamento. Aguarde alguns instantes.');
    emAndamento.add(chave);
    try {
        const cliente = http || require('./cliente_http').criarCliente(conf, { origem });
        const inicio = agora || horaLocal();
        const desde = conf.ultimaLeitura ? menosMinutos(conf.ultimaLeitura, FOLGA_MINUTOS) : menosMinutos(inicio, DIAS_INICIAIS * 1440);
        const conteudo = await cliente.lerArquivo(desde);
        const ctx = { req, origem: 'LEITURA' };
        const { resumo, cabecalho } = await processarArquivo(conf, conteudo, ctx);
        // A data avança mesmo com pedido com erro (decisão 5): ele fica com novas tentativas na tabela de controle
        const nova = cabecalho && cabecalho.data_arquivo && cabecalho.data_arquivo > '2000' ? cabecalho.data_arquivo : inicio;
        await gravarUltimaLeitura(conf, nova);
        await novasTentativas(conf, resumo, ctx);
        resumo.periodo_inicial = desde;
        resumo.ultima_leitura = nova;
        return resumo;
    } finally {
        emAndamento.delete(chave);
    }
}

/** Reprocessa pedidos já lidos (linhas de pedido_demander da mesma empresa) a partir das linhas guardadas. */
async function reprocessar(conf, registros, { req = null } = {}) {
    const resultados = [];
    for (const reg of registros) {
        await marcar(reg.ID, { TENTATIVAS: 0, PROXIMA_TENTATIVA: null, USUARIO_ID: Number(req && req.userId) || null });
        const [l] = await consultar(`SELECT LINHAS FROM ${B('principal')}.pedido_demander WHERE ID = :id`, { id: reg.ID });
        const p = arquivo.ler((l && l.LINHAS) || '', { semCabecalho: true }).pedidos[0];
        if (!p) { resultados.push({ id: reg.ID, numero: reg.NUMERO, resultado: 'erro', pendencia: 'As linhas guardadas deste pedido estão vazias ou inválidas' }); continue; }
        try {
            resultados.push({ id: reg.ID, numero: reg.NUMERO, ...(await processarPedido(conf, p, { req, forcar: true, origem: reg.ORIGEM || 'LEITURA' })) });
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
            if (r.lidos) console.log(`[demander] empresa ${conf.empresaId}: ${r.lidos} pedido(s) lido(s), ${r.importados} importado(s), ${r.com_erro} com erro`);
        } catch (erro) {
            if (erro.limite) continue; // limite da Demander: fica para a próxima rodada
            if (!(erro instanceof ErroImportacao)) console.error(`[demander] pedidos da empresa ${conf.empresaId}:`, erro.message);
        }
    }
}

module.exports = {
    importar, reprocessar, processarPedido, processarArquivo, montar, resolverCliente, itensDoPedido, parcelasDaForma, observacoes, situacaoNova,
    telefoneValido, formatarDocumento, conferirConfiguracao, rotina, Pendencia, ErroImportacao, SITUACOES, MAX_TENTATIVAS, ESPERAS_MINUTOS,
    FOLGA_MINUTOS, DIAS_INICIAIS, textoPendencia, faturarDepois,
};
