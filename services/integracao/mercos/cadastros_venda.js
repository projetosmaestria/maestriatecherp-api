const { QueryTypes } = require('sequelize');

/*
 * Integração Mercos — envio dos cadastros de venda pela fila (etapa 4; docs/integracao_mercos/decisoes.md, "Etapa 4"):
 * cliente (e as tabelas de preço, o vendedor e as condições de pagamento liberadas a ele), transportadora (fornecedor),
 * condição de pagamento (forma de pagamento do SAX), forma de pagamento (tipo de recebimento do SAX), status e tipo de
 * pedido. Corpos, endpoints e regras do desktop (uIntegracaoMercos.pas: integrarCliente, excluirCliente,
 * integrarTabelaPrecoCliente, integrarVendedorUsuarioCliente, integrarVendedorUsuarioClienteExclusao,
 * integrarCondicaoPagamentoCliente, integrarTransportadora, excluirTransportadora, integrarCondicaoPagamento,
 * excluirCondicaoPagamento, integrarFormaPagamento, excluirFormaPagamento, integrarStatus, excluirStatus,
 * integrarTipoPedido, excluirTipoPedido; filtros de InserePendenciaIntegracaoMercos, uFuncoesIntegracoes.pas).
 *
 * Envio (ID_OBJETO = código do registro no SAX): um PUT /<recurso>/<código> para cada código da Mercos do registro na
 * empresa (<tipo>_mercos_ids); sem código, POST /<recurso> e o código devolvido no cabeçalho MeusPedidosID vai para
 * <tipo>_mercos_ids (EMPRESA_ID = empresa da integração). Como o desktop ao enfileirar, só vai com "Somente sincronizar
 * itens com o campo Site" ligado e o registro marcado "Integrar com a Mercos" na empresa (<tipo>_mercos_filial); o envio
 * olha o estado atual do registro (desmarcado depois de entrar na fila: nada a enviar).
 *
 * Exclusão (VALOR = código da Mercos, gravado ao excluir no SAX; o registro já pode não existir no SAX): lê o registro
 * na Mercos (GET /<recurso>/<código>) e o devolve com "excluido": true (PUT /<recurso>/<código>), como o desktop. Já
 * excluído ou inexistente na Mercos: nada a fazer.
 *
 * Ligações do cliente (precisam do código do cliente na Mercos):
 *   TABELA_PRECO_CLIENTE        POST /clientes_tabela_preco { cliente_id, tabelas_liberadas: [códigos das tabelas] }
 *                               ou, sem tabela no cliente, POST /clientes_tabela_preco/liberar_todas { cliente_id }
 *   CONDICAO_PAGAMENTO_CLIENTE  POST /clientes_condicoes_pagamento { cliente_id, condicoes_pagamento_liberadas } ou
 *                               POST /clientes_condicoes_pagamento/liberar_todas { cliente_id }
 *   VENDEDOR_USUARIO_CLIENTE    POST /usuarios_clientes { cliente_id, usuario_id, liberado: true } com o vendedor do
 *                               cliente (usuário da Mercos da empresa, codigos.js); VALOR = código do vendedor anterior: antes,
 *                               { ..., usuario_id: anterior, liberado: false }. Com "Enviar o vínculo do vendedor com o
 *                               cliente (não limitar o acesso)" marcado, o desktop não aplica a restrição: nada a enviar.
 *   Cliente sem código ainda: aguarda se o CLIENTE dele está na fila da empresa; senão não vai (erro para o usuário).
 *
 * Diferenças conscientes em relação ao desktop: JSON montado por objeto (aspas e quebras de linha escapadas; o desktop
 * concatenava texto); e-mails repetidos e telefones só com zeros ficam de fora; condição do cliente sem código da Mercos
 * fica fora da lista (o desktop mandava um item vazio e a Mercos recusava); criado na Mercos sem o código devolvido é
 * erro definitivo (nova tentativa criaria outro registro lá); o espaço a mais no complemento do endereço de entrega sai.
 */

const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const db = () => require('../../../databases/sq_principal');
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const n = (v) => Number(v) || 0;
const sim = (conf, campo) => String(conf.valores && conf.valores[campo]).toUpperCase() === 'S';
const umaLinha = (v) => texto(v).replace(/[\r\n]+/g, ' ');
const corte = (v, max) => texto(String(v ?? '').slice(0, max));
const soNumeros = (v) => texto(v).replace(/\D/g, '');

const nada = (mensagem) => ({ ok: true, nada: true, mensagem });
const aguardar = (mensagem) => ({ ok: false, aguardar: true, mensagem });
const definitivo = (mensagem) => ({ ok: false, definitivo: true, mensagem });

/** Por objeto da fila: tabela de vínculo, recurso na Mercos e como ler o registro no SAX. */
const TIPOS = {
    CLIENTE: { nome: 'cliente', tipo: 'cliente', coluna: 'CLIENTE_ID', recurso: '/clientes', artigo: 'o cliente' },
    FORNECEDOR: { nome: 'transportadora', tipo: 'fornecedor', coluna: 'FORNECEDOR_ID', recurso: '/transportadoras', artigo: 'a transportadora' },
    CONDICAO_PAGAMENTO: { nome: 'condição de pagamento', tipo: 'forma_pagamento', coluna: 'FORMA_PAGAMENTO_ID', recurso: '/condicoes_pagamento', artigo: 'a condição de pagamento' },
    TIPO_RECEBIMENTO: { nome: 'forma de pagamento', tipo: 'tipo_recebimento', coluna: 'TIPO_RECEBIMENTO_ID', recurso: '/formas_pagamento', artigo: 'a forma de pagamento' },
    STATUS: { nome: 'status', tipo: 'status', coluna: 'STATUS_ID', recurso: '/pedidos/status', artigo: 'o status' },
    TIPO_PEDIDO: { nome: 'tipo de pedido', tipo: 'tipo_pedido', coluna: 'TIPO_PEDIDO_ID', recurso: '/pedidos/tipo', artigo: 'o tipo de pedido' },
};

/** Campos que a exclusão devolve à Mercos (lidos do registro lá), por objeto (excluirCliente etc. do desktop). */
const CAMPOS_EXCLUSAO = {
    CLIENTE: ['nome_fantasia', 'razao_social', 'tipo'],
    FORNECEDOR: ['nome', 'cidade', 'estado', 'informacoes_adicionais'],
    CONDICAO_PAGAMENTO: ['nome', 'valor_minimo'],
    TIPO_RECEBIMENTO: ['nome'],
    STATUS: ['nome'],
    TIPO_PEDIDO: ['nome'],
};

// ------------------------------------------------------------------------------------------------ leitura do banco

const CLIENTE_COLUNAS = `CODIGO, NOME, APELIDO, CPF, RG, SUFRAMA, CONVERT(OBSERVACOES USING utf8) AS OBSERVACOES, BLOQUEADO, VENDEDOR,
    EMAIL, EMAIL_FISCAL, CELULAR, TELEFONE_COM, TELEFONE_RES,
    ENDERECO, NUMERO, COMPLEMENTO, BAIRRO, CEP, CIDADE, ESTADO,
    ENDERECO_C, NUMERO_C, COMPLEMENTO_C, BAIRRO_C, CEP_C, CIDADE_C, ESTADO_C,
    ENDERECO_E, NUMERO_E, COMPLEMENTO_E, BAIRRO_E, CEP_E, CIDADE_E, ESTADO_E`;

/** Acesso ao banco (os testes trocam por opcoes.dados). */
const DADOS = {
    async registro(objeto, id) {
        const sql = {
            CLIENTE: `SELECT ${CLIENTE_COLUNAS} FROM ${B('publico')}.cad_clie WHERE CODIGO = :id`,
            FORNECEDOR: `SELECT CODIGO, NOME_FANTASIA, RAZAO_SOCIAL, CIDADE, ESTADO, CONVERT(OBSERVACOES USING utf8) AS OBSERVACOES, TELEFONE, FAX, CELULAR, TOLL_FREE
                FROM ${B('publico')}.cad_forn WHERE CODIGO = :id`,
            CONDICAO_PAGAMENTO: `SELECT CODIGO, DESCRICAO FROM ${B('publico')}.cad_fpgt WHERE CODIGO = :id`,
            TIPO_RECEBIMENTO: `SELECT CODIGO, NOME AS DESCRICAO FROM ${B('financeiro')}.tip_rece WHERE CODIGO = :id`,
            STATUS: `SELECT CODIGO, DESCRICAO FROM ${B('publico')}.cad_status WHERE CODIGO = :id`,
            TIPO_PEDIDO: `SELECT CODIGO, TIPO AS DESCRICAO FROM ${B('publico')}.tipos_pedidos WHERE CODIGO = :id`,
        }[objeto];
        const [r] = await consultar(sql, { id: n(id) });
        return r || null;
    },
    /** Códigos da Mercos do registro na empresa (<tipo>_mercos_ids), sem vazios nem repetidos. */
    async codigos(objeto, id, empresa) {
        const t = TIPOS[objeto];
        const linhas = await consultar(`SELECT DISTINCT TRIM(MERCOS_ID) AS m FROM ${B('publico')}.${t.tipo}_mercos_ids
            WHERE ${t.coluna} = :id AND EMPRESA_ID = :e AND TRIM(IFNULL(MERCOS_ID, '')) NOT IN ('', '0') ORDER BY m`, { id: n(id), e: n(empresa) });
        return linhas.map((l) => texto(l.m));
    },
    /** Marca "Integrar com a Mercos" da empresa (<tipo>_mercos_filial) e, no cliente, o segmento. */
    async filial(objeto, id, empresa) {
        const t = TIPOS[objeto];
        const extra = objeto === 'CLIENTE' ? ', SEGMENTO_MERCOS_ID AS segmento' : '';
        const [r] = await consultar(`SELECT INTEGRAR_MERCOS AS integrar${extra} FROM ${B('publico')}.${t.tipo}_mercos_filial
            WHERE ${t.coluna} = :id AND EMPRESA_ID = :e ORDER BY ID LIMIT 1`, { id: n(id), e: n(empresa) });
        return { integrar: texto(r && r.integrar).toUpperCase() === 'S', segmento: n(r && r.segmento) };
    },
    async salvarCodigo(objeto, id, empresa, mercosId) {
        const t = TIPOS[objeto];
        await executar(`INSERT INTO ${B('publico')}.${t.tipo}_mercos_ids (${t.coluna}, MERCOS_ID, EMPRESA_ID) VALUES (:id, :m, :e)`,
            { id: n(id), m: String(mercosId), e: n(empresa) });
    },
    /** Títulos vencidos em aberto do cliente (TCliente.getQtdeTitulosVencidos, com os dias de bloqueio do cliente). */
    async titulosVencidos(clienteId) {
        const [r] = await consultar(`SELECT COUNT(*) AS q FROM ${B('financeiro')}.ct_receb r JOIN ${B('publico')}.cad_clie c ON c.CODIGO = r.CLIENTE
            WHERE r.VALOR_PAGO = 0 AND (r.CAUCAO IS NULL OR r.CAUCAO <= '1900-01-01') AND IFNULL(r.AGRUP_DESTINO, 0) = 0
              AND r.VENCIMENTO < DATE_SUB(CURDATE(), INTERVAL IFNULL(c.DIAS_BLOQUEIO, 0) DAY) AND r.CLIENTE = :c`, { c: n(clienteId) });
        return n(r && r.q);
    },
    /** Códigos da Mercos, na empresa, das tabelas de preço liberadas ao cliente (tabprecos_cliente; codigos.js). */
    async tabelasDoCliente(clienteId, empresa) {
        const linhas = await consultar(`SELECT DISTINCT tc.COD_TABELA AS tabela FROM ${B('publico')}.tabprecos_cliente tc
            WHERE tc.CLIENTE = :c ORDER BY tc.COD_TABELA`, { c: n(clienteId) });
        const mapa = await require('./codigos').codigos(empresa, 'TABELA_PRECO', linhas.map((l) => n(l.tabela)));
        return linhas.map((l) => ({ tabela: n(l.tabela), mercos: n(mapa.get(n(l.tabela))) }));
    },
    /** Formas de pagamento liberadas ao cliente com o primeiro código da Mercos de cada uma na empresa (ou 0). */
    async formasDoCliente(clienteId, empresa) {
        const linhas = await consultar(`SELECT DISTINCT a.FORMA_PAGAMENTO_ID AS forma,
                (SELECT TRIM(m.MERCOS_ID) FROM ${B('publico')}.forma_pagamento_mercos_ids m WHERE m.FORMA_PAGAMENTO_ID = a.FORMA_PAGAMENTO_ID AND m.EMPRESA_ID = :e
                   AND TRIM(IFNULL(m.MERCOS_ID, '')) NOT IN ('', '0') ORDER BY m.ID LIMIT 1) AS m
            FROM ${B('publico')}.cliente_formas_pagamento a JOIN ${B('publico')}.cad_fpgt b ON b.CODIGO = a.FORMA_PAGAMENTO_ID
            WHERE a.CLIENTE_ID = :c ORDER BY a.FORMA_PAGAMENTO_ID`, { c: n(clienteId), e: n(empresa) });
        return linhas.map((l) => ({ forma: n(l.forma), mercos: n(l.m) }));
    },
    /** Código da Mercos, na empresa, do vendedor do cliente (cad_clie.VENDEDOR → usuário da Mercos; codigos.js). */
    async vendedorDoCliente(clienteId, empresa) {
        const [r] = await consultar(`SELECT IFNULL(c.VENDEDOR, 0) AS v FROM ${B('publico')}.cad_clie c WHERE c.CODIGO = :c`, { c: n(clienteId) });
        if (!(n(r && r.v) > 0)) return 0;
        return n(await require('./codigos').codigo(empresa, 'COLABORADOR', n(r.v)));
    },
    /** O cliente tem envio pendente na fila da empresa? */
    async naFila(objeto, id, empresa) {
        const [r] = await consultar(`SELECT 1 AS x FROM ${B('principal')}.pendencias_integracao WHERE API = 'MERCOS' AND OBJETO = :o AND ID_OBJETO = :id
            AND EMPRESA_ID = :e AND IFNULL(VALOR, '') = '' LIMIT 1`, { o: objeto, id: n(id), e: n(empresa) });
        return !!r;
    },
};

const dadosDe = (opcoes) => ({ ...DADOS, ...((opcoes && opcoes.dados) || {}) });
const empresaMercos = (conf) => require('./configuracao').paraCliente(conf);
const statusDe = (erro) => (erro && (erro.statusMercos || erro.status)) || 0;

function falha(erro, oque) {
    if (statusDe(erro) === 404) return definitivo(`Não enviado: ${oque} não existe na Mercos (${erro.message})`);
    return { ok: false, mensagem: `Não enviado: ${erro && erro.message ? erro.message : erro}` };
}

// ------------------------------------------------------------------------------------------------ corpos (puros)

function emails(...listas) {
    const saida = [];
    for (const item of listas.join(';').split(/[;,!\s]+/)) {
        const e = texto(item);
        if (e && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && !saida.some((x) => x.toLowerCase() === e.toLowerCase())) saida.push(e);
    }
    return saida;
}

/** Telefones com algum número (e não só zeros), sem repetir. */
function telefones(...lista) {
    const saida = [];
    for (const t of lista) {
        const num = soNumeros(t);
        if (!num || /^0+$/.test(num)) continue;
        if (!saida.includes(texto(t))) saida.push(texto(t));
    }
    return saida.map((numero) => ({ numero }));
}

const endereco = (c, s = '') => ({
    logradouro: texto(c[`ENDERECO${s}`]), numero: texto(c[`NUMERO${s}`]), complemento: texto(c[`COMPLEMENTO${s}`]), bairro: texto(c[`BAIRRO${s}`]),
    cep: texto(c[`CEP${s}`]), cidade: texto(c[`CIDADE${s}`]), estado: texto(c[`ESTADO${s}`]),
});
const adicional = (e) => ({
    cep: e.cep, endereco: corte(e.logradouro, 100), numero: corte(e.numero, 100), complemento: corte(e.complemento, 50),
    bairro: corte(e.bairro, 30), cidade: corte(e.cidade, 50), estado: e.estado,
});

/**
 * Corpo do cliente (integrarCliente do desktop). c: linha de cad_clie; segmento: SEGMENTO_MERCOS_ID da empresa;
 * bloqueado: bloqueio no B2B (cadastro bloqueado ou, com o parâmetro, títulos vencidos).
 */
function corpoCliente(c, { segmento = 0, bloqueado = false } = {}) {
    const principal = endereco(c);
    const cobranca = endereco(c, '_C');
    const entrega = endereco(c, '_E');
    const p = principal.logradouro ? principal : (cobranca.logradouro ? cobranca : entrega);
    let extra = null;
    if (cobranca.logradouro && p.logradouro !== cobranca.logradouro) extra = cobranca;
    else if (entrega.logradouro && p.logradouro !== entrega.logradouro) extra = entrega;
    const cpf = soNumeros(c.CPF);
    const corpo = {
        razao_social: umaLinha(c.NOME),
        nome_fantasia: umaLinha(c.APELIDO),
        tipo: cpf.length === 11 ? 'F' : 'J',
        cnpj: cpf,
        inscricao_estadual: umaLinha(c.RG),
        suframa: umaLinha(c.SUFRAMA),
        observacao: umaLinha(c.OBSERVACOES),
        bloqueado_b2b: bloqueado ? 'true' : 'false',
    };
    if (n(segmento) > 0) corpo.segmento_id = n(segmento);
    Object.assign(corpo, {
        rua: umaLinha(corte(p.logradouro, 100)), numero: umaLinha(corte(p.numero, 100)), complemento: umaLinha(corte(p.complemento, 50)),
        bairro: umaLinha(corte(p.bairro, 30)), cep: p.cep, cidade: umaLinha(corte(p.cidade, 50)), estado: p.estado,
    });
    const listaEmails = emails(c.EMAIL, c.EMAIL_FISCAL);
    if (listaEmails.length) corpo.emails = listaEmails.map((email) => ({ email }));
    const listaTelefones = telefones(c.CELULAR, c.TELEFONE_COM, c.TELEFONE_RES);
    if (listaTelefones.length) corpo.telefones = listaTelefones;
    if (extra) {
        corpo.enderecos_adicionais = [adicional(extra)];
        if (entrega.logradouro && extra.logradouro !== entrega.logradouro) corpo.enderecos_adicionais.push(adicional(entrega));
    }
    return corpo;
}

/** Corpo da transportadora (integrarTransportadora do desktop). f: linha de cad_forn. */
function corpoTransportadora(f) {
    const corpo = { nome: umaLinha(f.NOME_FANTASIA), cidade: umaLinha(f.CIDADE), estado: texto(f.ESTADO), informacoes_adicionais: umaLinha(f.OBSERVACOES) };
    const lista = telefones(f.TELEFONE, f.FAX, f.CELULAR, f.TOLL_FREE);
    if (lista.length) corpo.telefones = lista;
    return corpo;
}

/** Corpo dos cadastros só com o nome (condição de pagamento leva também o valor mínimo "0", como o desktop). */
function corpoNome(objeto, r) {
    const corpo = { nome: umaLinha(r.DESCRICAO) };
    if (objeto === 'CONDICAO_PAGAMENTO') corpo.valor_minimo = '0';
    return corpo;
}

/** Corpo da exclusão: os campos do registro lido na Mercos + excluido. */
function corpoExclusao(objeto, lido) {
    const corpo = {};
    for (const campo of CAMPOS_EXCLUSAO[objeto]) {
        let v = lido && lido[campo];
        if (campo === 'valor_minimo') v = String(Number(v) || 0);
        corpo[campo] = v ?? '';
    }
    corpo.excluido = true;
    return corpo;
}

// ------------------------------------------------------------------------------------------------ envio

/** Exclusão (VALOR = código da Mercos): não depende do registro no SAX. */
async function excluir(conf, cliente, objeto, mercosId) {
    const t = TIPOS[objeto];
    const caminho = `${t.recurso}/${n(mercosId)}`;
    let lido;
    try {
        lido = (await cliente.get(empresaMercos(conf), caminho)) || {};
    } catch (erro) {
        if (statusDe(erro) === 404) return nada(`${t.nome} ${mercosId} não existe mais na Mercos: nada a excluir`);
        return falha(erro, `${t.artigo} ${mercosId}`);
    }
    if (lido.excluido === true) return nada(`${t.nome} ${mercosId} já está excluído na Mercos`);
    try {
        await cliente.enviar(empresaMercos(conf), 'PUT', caminho, corpoExclusao(objeto, lido));
    } catch (erro) { return falha(erro, `${t.artigo} ${mercosId}`); }
    return { ok: true, mensagem: `exclusão enviada à Mercos: ${t.nome} ${mercosId}` };
}

/** PUT em cada código da empresa ou POST (e grava o código devolvido). */
async function enviarCadastro(conf, cliente, objeto, id, corpo, dados, nome) {
    const t = TIPOS[objeto];
    const codigos = await dados.codigos(objeto, id, conf.empresaId);
    try {
        if (codigos.length) {
            for (const codigo of codigos) await cliente.enviar(empresaMercos(conf), 'PUT', `${t.recurso}/${codigo}`, corpo);
            return { ok: true, mensagem: `${nome} atualizado na Mercos (código ${codigos.join(', ')})` };
        }
        const r = await cliente.enviar(empresaMercos(conf), 'POST', t.recurso, corpo);
        const novo = texto(r && r.id);
        if (!novo || novo === '0') {
            return definitivo(`${nome}: criado na Mercos, mas ela não devolveu o código: confira lá e informe o código em Mais ações > Mercos do cadastro antes de reenviar`);
        }
        await dados.salvarCodigo(objeto, id, conf.empresaId, novo);
        return { ok: true, mensagem: `${nome} enviado à Mercos (código ${novo})` };
    } catch (erro) { return falha(erro, `${t.artigo} ${codigos.join(', ') || id}`); }
}

/** Regra do desktop ao enfileirar: "Somente sincronizar itens com Site" ligado e o registro marcado na empresa. */
async function vaiParaMercos(conf, objeto, id, dados) {
    if (!sim(conf, 'somente_site')) return { motivo: '"Somente sincronizar itens com o campo Site" está desligado na integração: nada a enviar' };
    const f = await dados.filial(objeto, id, conf.empresaId);
    if (!f.integrar) return { motivo: `${TIPOS[objeto].nome} ${id} não está marcado para integrar com a Mercos nesta empresa: nada a enviar` };
    return { filial: f };
}

function processadorCadastro(objeto) {
    return async function processar(conf, cliente, id, p = {}, opcoes = {}) {
        const dados = dadosDe(opcoes);
        if (n(p.valor) > 0) return excluir(conf, cliente, objeto, n(p.valor));
        const r = await dados.registro(objeto, id);
        if (!r) return nada(`${TIPOS[objeto].nome} ${id} não existe mais no MaestriaTech: nada a enviar`);
        const vai = await vaiParaMercos(conf, objeto, id, dados);
        if (vai.motivo) return nada(vai.motivo);
        let corpo;
        let nome;
        if (objeto === 'CLIENTE') {
            let bloqueado = texto(r.BLOQUEADO).toUpperCase() === 'S';
            if (!bloqueado && sim(conf, 'bloquear_vencidos')) bloqueado = (await dados.titulosVencidos(id)) > 0;
            corpo = corpoCliente(r, { segmento: vai.filial.segmento, bloqueado });
            nome = `cliente ${id} (${texto(r.APELIDO) || texto(r.NOME)})`;
        } else if (objeto === 'FORNECEDOR') {
            corpo = corpoTransportadora(r);
            nome = `transportadora ${id} (${texto(r.NOME_FANTASIA) || texto(r.RAZAO_SOCIAL)})`;
        } else {
            corpo = corpoNome(objeto, r);
            nome = `${TIPOS[objeto].nome} ${id} (${texto(r.DESCRICAO)})`;
        }
        return enviarCadastro(conf, cliente, objeto, id, corpo, dados, nome);
    };
}

/** Código do cliente na Mercos para as ligações; sem ele, aguarda o CLIENTE na fila ou não vai. */
async function codigoDoCliente(conf, id, dados, { semCodigo = 'erro' } = {}) {
    const [codigo] = await dados.codigos('CLIENTE', id, conf.empresaId);
    if (codigo) return { codigo: n(codigo) };
    if (await dados.naFila('CLIENTE', id, conf.empresaId)) return { r: aguardar(`Aguardando o envio do cliente ${id} à Mercos (ele ainda não tem código lá)`) };
    if (semCodigo === 'nada') return { r: nada(`o cliente ${id} não tem código da Mercos nesta empresa: nada a enviar`) };
    return { r: definitivo(`Não enviado: o cliente ${id} não tem código da Mercos nesta empresa (envie o cliente antes)`) };
}

/** Pré-condições comuns das ligações do cliente. */
async function preparaLigacao(conf, id, dados, opcoesCodigo) {
    const r = await dados.registro('CLIENTE', id);
    if (!r) return { r: nada(`o cliente ${id} foi excluído do MaestriaTech: nada a enviar`) };
    const vai = await vaiParaMercos(conf, 'CLIENTE', id, dados);
    if (vai.motivo) return { r: nada(vai.motivo) };
    return codigoDoCliente(conf, id, dados, opcoesCodigo);
}

async function TABELA_PRECO_CLIENTE(conf, cliente, id, p = {}, opcoes = {}) {
    const dados = dadosDe(opcoes);
    const c = await preparaLigacao(conf, id, dados);
    if (c.r) return c.r;
    const tabelas = await dados.tabelasDoCliente(id, conf.empresaId);
    const todas = !tabelas.length;
    const caminho = todas ? '/clientes_tabela_preco/liberar_todas' : '/clientes_tabela_preco';
    const corpo = todas ? { cliente_id: c.codigo } : { cliente_id: c.codigo, tabelas_liberadas: tabelas.filter((t) => t.mercos > 0).map((t) => t.mercos) };
    try {
        await cliente.enviar(empresaMercos(conf), 'POST', caminho, corpo);
    } catch (erro) { return falha(erro, `o cliente ${c.codigo}`); }
    return { ok: true, mensagem: todas ? `todas as tabelas de preço liberadas ao cliente ${id} na Mercos` : `tabelas de preço do cliente ${id} enviadas à Mercos (${corpo.tabelas_liberadas.join(', ') || 'nenhuma com código da Mercos'})` };
}

async function CONDICAO_PAGAMENTO_CLIENTE(conf, cliente, id, p = {}, opcoes = {}) {
    const dados = dadosDe(opcoes);
    const c = await preparaLigacao(conf, id, dados);
    if (c.r) return c.r;
    const formas = (await dados.formasDoCliente(id, conf.empresaId)).filter((f) => f.mercos > 0);
    const todas = !formas.length;
    const caminho = todas ? '/clientes_condicoes_pagamento/liberar_todas' : '/clientes_condicoes_pagamento';
    const corpo = todas ? { cliente_id: c.codigo } : { cliente_id: c.codigo, condicoes_pagamento_liberadas: [...new Set(formas.map((f) => f.mercos))] };
    try {
        await cliente.enviar(empresaMercos(conf), 'POST', caminho, corpo);
    } catch (erro) { return falha(erro, `o cliente ${c.codigo}`); }
    return { ok: true, mensagem: todas ? `todas as condições de pagamento liberadas ao cliente ${id} na Mercos` : `condições de pagamento do cliente ${id} enviadas à Mercos (${corpo.condicoes_pagamento_liberadas.join(', ')})` };
}

async function VENDEDOR_USUARIO_CLIENTE(conf, cliente, id, p = {}, opcoes = {}) {
    const dados = dadosDe(opcoes);
    const c = await preparaLigacao(conf, id, dados, { semCodigo: 'nada' });
    if (c.r) return c.r;
    if (sim(conf, 'enviar_vinculo_vendedor')) return nada('"Enviar o vínculo do vendedor com o cliente (não limitar o acesso)" está marcado: o acesso do vendedor não é limitado na Mercos');
    const anterior = n(p.valor);
    const atual = await dados.vendedorDoCliente(id, conf.empresaId);
    try {
        if (anterior > 0 && anterior !== atual) {
            await cliente.enviar(empresaMercos(conf), 'POST', '/usuarios_clientes', { cliente_id: c.codigo, usuario_id: anterior, liberado: false });
        }
        if (atual > 0) await cliente.enviar(empresaMercos(conf), 'POST', '/usuarios_clientes', { cliente_id: c.codigo, usuario_id: atual, liberado: true });
    } catch (erro) { return falha(erro, `o cliente ${c.codigo}`); }
    if (!(atual > 0)) return anterior > 0 ? { ok: true, mensagem: `vendedor ${anterior} retirado do cliente ${id} na Mercos (o vendedor atual não tem código da Mercos)` } : nada('o vendedor do cliente não tem código da Mercos: nada a enviar');
    return { ok: true, mensagem: `vendedor ${atual} liberado ao cliente ${id} na Mercos${anterior > 0 && anterior !== atual ? ` (vendedor ${anterior} retirado)` : ''}` };
}

const PROCESSADORES = {
    CLIENTE: processadorCadastro('CLIENTE'),
    TABELA_PRECO_CLIENTE,
    VENDEDOR_USUARIO_CLIENTE,
    CONDICAO_PAGAMENTO_CLIENTE,
    FORNECEDOR: processadorCadastro('FORNECEDOR'),
    CONDICAO_PAGAMENTO: processadorCadastro('CONDICAO_PAGAMENTO'),
    TIPO_RECEBIMENTO: processadorCadastro('TIPO_RECEBIMENTO'),
    STATUS: processadorCadastro('STATUS'),
    TIPO_PEDIDO: processadorCadastro('TIPO_PEDIDO'),
};

module.exports = { PROCESSADORES, TIPOS, CAMPOS_EXCLUSAO, DADOS, corpoCliente, corpoTransportadora, corpoNome, corpoExclusao, emails, telefones };
