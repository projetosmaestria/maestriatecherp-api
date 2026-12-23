const { QueryTypes } = require('sequelize');
const conversao = require('./conversao');

/*
 * Integração Mercos — importação dos pedidos pelo SAX Web (etapa 2; docs/integracao_mercos/decisoes.md, "Etapa 2").
 * Regras do desktop (uIntegracaoMercos.pas: sincronizarPedidos, getPedidoMercos, TPedidoMercos.novoPedidoCompra), com
 * as diferenças combinadas:
 *
 * Leitura: GET /v2/pedidos?alterado_apos=<última leitura − FOLGA_MINUTOS> com TODAS as páginas (o desktop lia só a
 * primeira, até 50 pedidos). Sem leitura anterior: os últimos DIAS_INICIAIS dias. A data (integracao_mercos.
 * DATA_HORA_PEDIDO_MERCOS, a mesma do desktop) avança para a maior ultima_alteracao lida; pedido com erro NÃO trava o
 * avanço: fica na tabela de controle com novas tentativas (5, 15, 60 e 240 minutos, até MAX_TENTATIVAS).
 *
 * Controle: principal.pedido_mercos_importacao (uma linha por empresa + id do pedido na Mercos), ligada ao cad_orca
 * (PEDIDO_ID) ou ao cad_comp (PEDIDO_COMPRA_ID). SITUACAO: AGUARDANDO · IMPORTADO · COM_ERRO (não gravado) ·
 * DESCARTADO (pelo usuário) · CANCELADO. O JSON do pedido vai também para pedido_mercos / pedido_compra_mercos, como o
 * desktop (ele usa ao enviar alterações do pedido).
 *
 * Pedido já existente: cad_orca.COD_EXTERNO = id com MERCOS = 'S' (o desktop não olhava o canal) ou cad_comp.
 * CODIGO_EXTERNO = id com MERCOS = 'S'. Faturado: nada muda. Orçamento (EA) que virou pedido: aprovado com "Aprovar no
 * SAX o orçamento que virou pedido" e "Pedidos entram como" = pedido, se não foi alterado no SAX depois da importação
 * (o desktop regravava o pedido inteiro; as alterações do pedido chegam na etapa 5). Cancelado na Mercos: cancelado
 * no SAX com "Cancelar no SAX", se não foi faturado nem separado; senão, pendência.
 *
 * Pedido novo: status 1 → EA ("Importar os orçamentos"); status 2 → AI ("Importar os pedidos"; EA com "Pedidos entram
 * como orçamento"); status 0 não entra. Tipo de pedido igual ao "Tipo de pedido que vira pedido de compra": entra como
 * pedido de compra em aberto (cad_comp) para o fornecedor ligado ao cliente.
 *
 * Gravação: as peças da gravação única do pedido (controllers/vendas/pedido_venda_gravacao.js `interno`) numa transação
 * (cad_orca + pro_orca + par_orca, impostos, códigos conferidos, auditoria). Depois: pendência STATUS_PEDIDO (o desktop
 * envia a situação à Mercos até a etapa 3), estoque dos itens com "Reenviar o estoque" e solicitação de compra do item
 * sem estoque com a opção.
 */

const MAX_TENTATIVAS = 5;
const ESPERAS_MINUTOS = [5, 15, 60, 240];
const FOLGA_MINUTOS = 10;
const DIAS_INICIAIS = Number(process.env.MERCOS_PEDIDOS_DIAS_INICIAIS) || 3;
const SITUACOES = { AGUARDANDO: 'Aguardando', IMPORTADO: 'Importado', COM_ERRO: 'Não importado', DESCARTADO: 'Descartado', CANCELADO: 'Cancelado' };
const STATUS_MERCOS = { ORCAMENTO: 'Orçamento', PEDIDO: 'Pedido', CANCELADO: 'Cancelado' };
/** Prioridade da pendência no desktop (posição do objeto na lista de InserePendenciaIntegracaoMercos + 1). */
const PRIORIDADES = { ESTOQUE_PRODUTO: 15, STATUS_PEDIDO: 21 };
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

const { r2, texto } = conversao;
const n = (v) => Number(v) || 0;
const emAndamento = new Set();

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const prefixo = () => require('../../../utils/banco_empresa').prefixo();
const gravacao = () => require('../../../controllers/vendas/pedido_venda_gravacao').interno;
const vendas = () => require('../../../controllers/vendas/pedido_venda').interno;
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db().query(sql, { replacements, transaction });
const reqSistema = (req) => req || { userId: 0, headers: {}, origemAuditoria: 'SAXWEB MERCOS' };
const opcao = (conf, campo) => (conf.valores || {})[campo];
const sim = (conf, campo) => opcao(conf, campo) === 'S';

function horaLocal(somaMin = 0) {
    const d = new Date(Date.now() + somaMin * 60000);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function menosMinutos(dataHora, min) {
    const d = new Date(`${dataHora.replace(' ', 'T')}`);
    d.setMinutes(d.getMinutes() - min);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
const textoPendencia = (lista) => {
    const t = [...new Set((lista || []).filter(Boolean))].join(' · ');
    return t ? (t.length > 200 ? `${t.slice(0, 197)}...` : t) : null;
};

// ------------------------------------------------------------------------------------------------- tabela de controle

const T_CONTROLE = () => `${B('principal')}.pedido_mercos_importacao`;

async function registroDo(empresaId, mercosId, transaction = null, travar = false) {
    const [l] = await consultar(`SELECT ID, EMPRESA_ID, MERCOS_ID, NUMERO, PEDIDO_ID, PEDIDO_COMPRA_ID, SITUACAO, STATUS_MERCOS, PENDENCIA, TENTATIVAS, VERSAO_PEDIDO,
            DATE_FORMAT(DATA_ALTERACAO_MERCOS, '%Y-%m-%d %H:%i:%s') AS DATA_ALTERACAO_MERCOS,
            IF(PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW(), 'S', 'N') AS PODE_TENTAR
          FROM ${T_CONTROLE()} WHERE EMPRESA_ID = :empresa AND MERCOS_ID = :id ${travar ? 'FOR UPDATE' : ''}`,
    { empresa: n(empresaId), id: n(mercosId) }, transaction);
    return l || null;
}

async function registrarLeitura(conf, pedido) {
    const r = conversao.resumo(pedido);
    const repl = {
        empresa: conf.empresaId, id: n(pedido.id), numero: texto(pedido.numero).slice(0, 20) || null, status: conversao.statusMercos(pedido),
        emissao: conversao.data(pedido.data_emissao), cliente: n(pedido.cliente_id) || null,
        nome: (r.cliente.nome_fantasia || r.cliente.razao_social).slice(0, 100) || null, doc: r.cliente.documento || null,
        total: r2(pedido.total), resumo: JSON.stringify(r),
    };
    await executar(`INSERT INTO ${T_CONTROLE()} (EMPRESA_ID, MERCOS_ID, NUMERO, STATUS_MERCOS, DATA_EMISSAO, CLIENTE_MERCOS_ID, CLIENTE_NOME,
            CLIENTE_DOCUMENTO, VALOR_TOTAL, RESUMO, SITUACAO, TENTATIVAS, DATA_CADASTRO)
        VALUES (:empresa, :id, :numero, :status, :emissao, :cliente, :nome, :doc, :total, :resumo, 'AGUARDANDO', 0, NOW())
        ON DUPLICATE KEY UPDATE NUMERO = VALUES(NUMERO), STATUS_MERCOS = VALUES(STATUS_MERCOS), DATA_EMISSAO = VALUES(DATA_EMISSAO),
            CLIENTE_MERCOS_ID = VALUES(CLIENTE_MERCOS_ID), CLIENTE_NOME = VALUES(CLIENTE_NOME), CLIENTE_DOCUMENTO = IFNULL(VALUES(CLIENTE_DOCUMENTO), CLIENTE_DOCUMENTO),
            VALOR_TOTAL = VALUES(VALOR_TOTAL), RESUMO = VALUES(RESUMO)`, repl);
    return registroDo(conf.empresaId, pedido.id);
}

async function marcar(id, campos, transaction = null) {
    const sets = Object.keys(campos).map((k) => `${k} = :${k}`);
    await executar(`UPDATE ${T_CONTROLE()} SET ${sets.join(', ')}, DATA_ATUALIZACAO = NOW() WHERE ID = :id`, { ...campos, id }, transaction);
}

async function registrarErro(registro, pedido, erro) {
    const tentativas = Math.min(255, n(registro.TENTATIVAS) + 1);
    const espera = ESPERAS_MINUTOS[tentativas - 1];
    const lista = erro instanceof Pendencia ? erro.lista : [`Erro ao importar: ${erro && erro.message ? erro.message : erro}`];
    await marcar(registro.ID, {
        SITUACAO: 'COM_ERRO', PENDENCIA: textoPendencia(lista), MENSAGEM: lista.join('\n').slice(0, 5000), TENTATIVAS: tentativas,
        PROXIMA_TENTATIVA: tentativas < MAX_TENTATIVAS && espera ? horaLocal(espera) : null,
        DATA_ALTERACAO_MERCOS: conversao.dataHora(pedido.ultima_alteracao),
    });
    // pendência de cadastro (vínculo, documento, setor...) aguarda o ajuste; erro é falha ao gravar
    return { resultado: erro instanceof Pendencia ? 'pendencia' : 'erro', pendencia: textoPendencia(lista) };
}

// ------------------------------------------------------------------------------------------------- vínculos

/** Registro do SAX ligado ao código da Mercos na empresa (tabelas <tipo>_mercos_ids do desktop). */
async function vinculado(tipo, coluna, empresaId, mercosId) {
    if (!n(mercosId)) return [];
    const l = await consultar(`SELECT DISTINCT ${coluna} AS codigo FROM ${B('publico')}.${tipo}_mercos_ids
        WHERE EMPRESA_ID = :empresa AND TRIM(MERCOS_ID) = :mercos`, { empresa: n(empresaId), mercos: String(n(mercosId)) });
    return l.map((x) => n(x.codigo)).filter(Boolean);
}

async function codigoIbge(cidade, uf) {
    if (!cidade || !UF_CODIGO[uf]) return '';
    const semAcento = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    try {
        const [l] = await consultar(`SELECT CODIGO_IBGE AS ibge FROM ${B('publico')}.municipios WHERE UF = :uf AND UPPER(NOME) IN (:nomes) LIMIT 1`,
            { uf: String(UF_CODIGO[uf]), nomes: [...new Set([String(cidade).toUpperCase(), semAcento(cidade)])] });
        return l && n(l.ibge) ? String(l.ibge) : '';
    } catch (e) { return ''; }
}

/**
 * Colaborador do SAX com o código do usuário da Mercos NA EMPRESA (Colaboradores > Mais ações > Mercos; codigos.js:
 * a linha da empresa ou, com uma conta Mercos só na base, cad_vend.MERCOS_ID do desktop).
 */
async function colaboradorMercos(mercosId, empresa) {
    if (!n(mercosId)) return 0;
    return n(await require('./codigos').registro(empresa, 'COLABORADOR', String(n(mercosId))));
}

const COLUNAS_CLIENTE = `CODIGO AS codigo, TRIM(NOME) AS nome, TRIM(APELIDO) AS apelido, TRIM(CPF) AS doc, TRIM(RG) AS rg, TRIM(EMAIL) AS email,
    TRIM(TELEFONE_COM) AS telefone, TRIM(CELULAR) AS celular, TRIM(TELEFONE_RES) AS telefone_res, TRIM(ENDERECO) AS endereco, TRIM(NUMERO) AS numero,
    TRIM(COMPLEMENTO) AS complemento, TRIM(BAIRRO) AS bairro, TRIM(CIDADE) AS cidade, TRIM(ESTADO) AS estado, TRIM(CEP) AS cep,
    IFNULL(VENDEDOR, 0) AS vendedor, IFNULL(TRANSPORTADORA, 0) AS transportadora, IFNULL(FORNECEDOR_COPIA_ID, 0) AS fornecedor_copia`;

/** Cliente do SAX: pelo código da Mercos da empresa (cliente_mercos_ids), depois pelo CPF/CNPJ (só dígitos). */
async function acharCliente(conf, mercosId, doc) {
    const ligados = await vinculado('cliente', 'CLIENTE_ID', conf.empresaId, mercosId);
    if (ligados.length) {
        const [c] = await consultar(`SELECT ${COLUNAS_CLIENTE} FROM ${B('publico')}.cad_clie WHERE CODIGO IN (:c) ORDER BY (IFNULL(ATIVO, 'S') <> 'N') DESC, CODIGO LIMIT 1`, { c: ligados });
        if (c) return { ...c, ligado: true };
    }
    const d = conversao.digitos(doc);
    if (d.length !== 11 && d.length !== 14) return null;
    const [c] = await consultar(`SELECT ${COLUNAS_CLIENTE} FROM ${B('publico')}.cad_clie
         WHERE REPLACE(REPLACE(REPLACE(REPLACE(CPF, '.', ''), '-', ''), '/', ''), ' ', '') = :d
         ORDER BY (IFNULL(ATIVO, 'S') <> 'N') DESC, CODIGO LIMIT 1`, { d });
    return c ? { ...c, ligado: false } : null;
}

const ROTULOS_CLIENTE = {
    nome: 'Nome', apelido: 'Nome fantasia', doc: 'CPF/CNPJ', rg: 'RG/Inscrição estadual', email: 'E-mail', telefone: 'Telefone comercial', celular: 'Celular',
    telefone_res: 'Telefone residencial', endereco: 'Endereço', numero: 'Número', complemento: 'Complemento', bairro: 'Bairro', cidade: 'Cidade', estado: 'UF', cep: 'CEP',
};
const CAMPOS_ENDERECO = ['endereco', 'numero', 'complemento', 'bairro', 'cidade', 'estado', 'cep'];
const vazio = (v) => !String(v ?? '').trim() || /^\(?0*\)?[\s0-]*$/.test(String(v).replace(/[()]/g, '')) || String(v).replace(/\D/g, '') === '00000000';

/** Liga o cliente ao código da Mercos na empresa (cliente_mercos_ids) e marca a empresa (cliente_mercos_filial com o segmento). */
async function ligarCliente(conf, codigo, dados, { filial = true } = {}) {
    const [ja] = await consultar(`SELECT 1 AS x FROM ${B('publico')}.cliente_mercos_ids WHERE EMPRESA_ID = :empresa AND TRIM(MERCOS_ID) = :mercos LIMIT 1`,
        { empresa: conf.empresaId, mercos: String(dados.mercos_id) });
    if (!ja) {
        await executar(`INSERT INTO ${B('publico')}.cliente_mercos_ids (CLIENTE_ID, EMPRESA_ID, MERCOS_ID) VALUES (:c, :empresa, :mercos)`,
            { c: codigo, empresa: conf.empresaId, mercos: String(dados.mercos_id) });
    }
    if (!filial) return;
    const [f] = await consultar(`SELECT 1 AS x FROM ${B('publico')}.cliente_mercos_filial WHERE CLIENTE_ID = :c AND EMPRESA_ID = :empresa LIMIT 1`, { c: codigo, empresa: conf.empresaId });
    if (!f) {
        await executar(`INSERT INTO ${B('publico')}.cliente_mercos_filial (CLIENTE_ID, EMPRESA_ID, SEGMENTO_MERCOS_ID, INTEGRAR_MERCOS) VALUES (:c, :empresa, :seg, 'S')`,
            { c: codigo, empresa: conf.empresaId, seg: dados.segmento || null });
    }
}

/**
 * Cadastra ou atualiza o cliente do pedido. Existente: com "Atualizar o cadastro do cliente" recebe os dados da Mercos;
 * sem ela, só os campos vazios (decisão 8; o desktop só mexia com a opção). Novo: com os dados de GET /v1/clientes/{id},
 * inativo com "Cliente novo entra inativo", a observação configurada e o vendedor de quem o cadastrou com a opção.
 */
async function resolverCliente(conf, dados, existente, vendedorNovo, req) {
    const auditoria = require('../../../utils/auditoria');
    const servico = require('../../geral/cliente');
    if (existente) {
        const novos = {};
        const atualizar = sim(conf, 'atualizar_cliente');
        for (const campo of ['nome', 'apelido', 'rg', 'email', 'telefone', 'celular', 'telefone_res']) {
            if (dados[campo] && (atualizar ? dados[campo] !== existente[campo] : vazio(existente[campo]))) novos[campo] = dados[campo];
        }
        if (dados.doc && (atualizar ? conversao.digitos(dados.doc) !== conversao.digitos(existente.doc) : vazio(existente.doc))) novos.doc = dados.doc;
        if (dados.endereco && (atualizar || vazio(existente.endereco))) {
            for (const c of CAMPOS_ENDERECO) if (dados[c] !== undefined && (dados[c] || '') !== (existente[c] || '')) novos[c] = dados[c];
        }
        if (Object.keys(novos).length) {
            if (novos.cidade || novos.estado) novos.codigo_ibge = await codigoIbge(novos.cidade || existente.cidade, novos.estado || existente.estado);
            if (novos.email) novos.email_fiscal = novos.email;
            await servico.update({ codigo: existente.codigo, ...novos });
            const chaves = Object.keys(novos).filter((k) => ROTULOS_CLIENTE[k]);
            await auditoria.registrar(reqSistema(req), {
                tabela: 'cad_clie', entidade: 'Cliente', registroId: existente.codigo, acao: 'A', rotulos: ROTULOS_CLIENTE,
                antes: Object.fromEntries(chaves.map((k) => [k, existente[k] || ''])), depois: Object.fromEntries(chaves.map((k) => [k, novos[k]])),
                descricao: `${existente.apelido || existente.nome}: ${atualizar ? 'atualizado' : 'dados vazios preenchidos'} pelo pedido da Mercos`,
            });
        }
        if (!existente.ligado) await ligarCliente(conf, existente.codigo, dados, { filial: false });
        return { codigo: n(existente.codigo), criado: false, vendedor: n(existente.vendedor), transportadora: n(existente.transportadora), fornecedor_copia: n(existente.fornecedor_copia) };
    }
    const Cliente = require('../../../models/geral/cliente');
    const obs = `Cliente cadastrado pela integração Mercos ${dados.mercos_id}/${dados.nome}`;
    const extra = texto(opcao(conf, 'observacao_cliente_novo'));
    const novo = {
        tipo: dados.tipo, nome: dados.nome, apelido: dados.apelido, doc: dados.doc, rg: dados.rg, email: dados.email, email_fiscal: dados.email,
        telefone: dados.telefone, celular: dados.celular, telefone_res: dados.telefone_res, endereco: dados.endereco, numero: dados.numero,
        complemento: dados.complemento, bairro: dados.bairro, cidade: dados.cidade, estado: dados.estado, cep: dados.cep,
        codigo_ibge: await codigoIbge(dados.cidade, dados.estado), pais: '1058', ativo: sim(conf, 'cliente_novo_bloqueado') ? 'N' : 'S',
        vendedor_id: n(vendedorNovo), indicador_presenca: 1, consumidor_final: dados.tipo === 'F' ? 'S' : 'N',
        observacoes: extra ? `${obs} - ${extra}` : obs, obs_bancaria: '', obs_comercial1: '', obs_comercial2: '', obs_comercial3: '', obs_pessoal: '',
        subregioes: [], contatos: [],
    };
    for (const [nome, attr] of Object.entries((Cliente && Cliente.rawAttributes) || {})) {
        if (nome === 'codigo' || attr.allowNull !== false || novo[nome] !== undefined) continue;
        novo[nome] = /INT|DECIMAL|FLOAT|DOUBLE/.test(String(attr.type && attr.type.key)) ? 0 : '';
    }
    const criado = await servico.create(novo);
    const codigo = n(criado && criado.codigo);
    await ligarCliente(conf, codigo, dados);
    await auditoria.registrar(reqSistema(req), {
        tabela: 'cad_clie', entidade: 'Cliente', registroId: codigo, acao: 'I', antes: null, rotulos: ROTULOS_CLIENTE,
        depois: Object.fromEntries(Object.keys(ROTULOS_CLIENTE).map((k) => [k, novo[k]])),
        descricao: `${dados.apelido || dados.nome}: cadastrado pelo pedido da Mercos`,
    });
    return { codigo, criado: true, vendedor: n(vendedorNovo), transportadora: 0, fornecedor_copia: 0 };
}

/**
 * Itens → produtos do SAX pelo código da Mercos da empresa (produto_mercos_ids, com a unidade em UNIDADE_ID =
 * cad_unid.CODIGO = unid_prod.CODUNID). Sem vínculo: pendência que impede (o desktop também não gravava).
 */
async function produtosDosItens(conf, itens, tabelaPadrao) {
    const problemas = [];
    const linhas = [];
    const codigos = [...new Set(itens.map((i) => String(n(i.produto_id))).filter((c) => c !== '0'))];
    const ligados = codigos.length ? await consultar(`SELECT TRIM(i.MERCOS_ID) AS codigo, i.PRODUTO_ID AS produto, IFNULL(i.UNIDADE_ID, 0) AS unidade
        FROM ${B('publico')}.produto_mercos_ids i JOIN ${B('publico')}.cad_prod p ON p.CODIGO = i.PRODUTO_ID
        WHERE i.EMPRESA_ID = :empresa AND TRIM(i.MERCOS_ID) IN (:codigos)`, { empresa: conf.empresaId, codigos }) : [];
    const produtos = [...new Set(ligados.map((l) => n(l.produto)))];
    const unidades = produtos.length ? await consultar(`SELECT PRODUTO AS p, IFNULL(CODUNID, 0) AS codunid, TRIM(SIGLA) AS sigla, ITEM AS item,
            FATOR_VAL AS fv, FATOR_QTDE AS fq, IFNULL(PADR_SAI, 'N') AS padrao FROM ${B('publico')}.unid_prod WHERE PRODUTO IN (:produtos) ORDER BY PRODUTO, ITEM`,
    { produtos }) : [];
    const tabelasMercos = [...new Set(itens.map((i) => n(i.tabela_preco_id)).filter(Boolean))];
    // Tabela do SAX pelo código da Mercos da empresa (codigos.js)
    const tabelas = [];
    for (const t of tabelasMercos) {
        const codigo = await require('./codigos').registro(conf.empresaId, 'TABELA_PRECO', String(t));
        if (codigo) tabelas.push({ mercos: t, codigo });
    }
    const descontoExplicito = sim(conf, 'desconto_explicito');
    const separar = sim(conf, 'separar_automaticamente');
    itens.forEach((it, k) => {
        const codigo = String(n(it.produto_id));
        const nome = `${texto(it.produto_codigo)}${it.produto_nome ? ` - ${texto(it.produto_nome)}` : ''}`;
        const achados = ligados.filter((l) => l.codigo === codigo);
        const distintos = [...new Set(achados.map((a) => `${a.produto}|${a.unidade}`))];
        if (!achados.length) {
            problemas.push(`Produto ${codigo} da Mercos (${nome}) sem vínculo: ligue o código ao produto em Produtos > Mais ações > Mercos`);
            return;
        }
        if (distintos.length > 1) {
            problemas.push(`Código ${codigo} da Mercos (${nome}) ligado a mais de um produto ou unidade (${achados.map((a) => a.produto).join(', ')}): deixe o código em um só`);
            return;
        }
        const produto = n(achados[0].produto);
        const doProduto = unidades.filter((u) => n(u.p) === produto);
        const u = doProduto.find((x) => n(x.codunid) === n(achados[0].unidade) && n(achados[0].unidade) > 0) || doProduto.find((x) => x.padrao === 'S') || doProduto[0];
        const preco = conversao.precoDoItem(it, descontoExplicito);
        if (!(preco.quantidade > 0)) { problemas.push(`Produto ${nome}: quantidade zerada no pedido da Mercos`); return; }
        const tab = tabelas.find((t) => n(t.mercos) === n(it.tabela_preco_id));
        linhas.push({
            sequencia: k + 1, produto, quantidade: preco.quantidade, unitario: preco.unitario, desconto: preco.desconto,
            bruto: r2(preco.quantidade * preco.unitario), impostos: {}, tabela: tab ? n(tab.codigo) : n(tabelaPadrao),
            unidade: u ? { item: n(u.item) || 1, sigla: texto(u.sigla), fv: Number(u.fv) || 1, fq: Number(u.fq) || 1 } : null,
            extras: separar ? { QTDE_SEPARADA: preco.quantidade } : {}, nome,
        });
    });
    linhas.forEach((l, i) => { l.sequencia = i + 1; });
    return { linhas, problemas };
}

/** Tabela de preço padrão da integração (mercos_tabela_preco com PADRAO = 'S'). */
async function tabelaPadrao(conf) {
    if (!conf.id) return 0;
    const [t] = await consultar(`SELECT TABELA_PRECO_ID AS t FROM ${B('principal')}.mercos_tabela_preco WHERE INTEGRACAO_MERCOS_ID = :id AND PADRAO = 'S' ORDER BY ID LIMIT 1`, { id: conf.id });
    return t ? n(t.t) : 0;
}

/** Status do pedido: o do tipo de pedido (mercos_tipo_pedido), senão o status inicial. */
async function statusDoPedido(conf, tipoPedido) {
    if (conf.id && tipoPedido) {
        const [s] = await consultar(`SELECT STATUS_PEDIDO_ID AS s FROM ${B('principal')}.mercos_tipo_pedido WHERE INTEGRACAO_MERCOS_ID = :id AND TIPO_PEDIDO_ID = :tipo ORDER BY ID LIMIT 1`,
            { id: conf.id, tipo: tipoPedido });
        if (s && n(s.s)) return n(s.s);
    }
    return n(opcao(conf, 'status_pedido_id'));
}

/**
 * Setor de estoque: o do vendedor × tipo de pedido na empresa (mercos_colaborador_setor) ou, sem linha da empresa e com
 * uma conta Mercos só na base, o do desktop (setor_estoque_tipo_pedid_mercos); senão o padrão da integração.
 */
async function setorDoPedido(conf, vendedor, tipoPedido) {
    if (vendedor && tipoPedido) {
        const s = await require('./colaborador').setorDoTipo(conf.empresaId, vendedor, tipoPedido);
        if (s) return s;
    }
    return n(opcao(conf, 'setor_estoque_id'));
}

// ------------------------------------------------------------------------------------------------- montagem

/**
 * Tudo o que o pedido precisa antes de gravar (só leituras; o cliente é gravado em gravarNovo). Pendência que impede →
 * Pendencia; as demais → avisos (a decisão 6: vínculo de pagamento ou transportadora faltando usa o padrão e avisa).
 */
async function montar(conf, pedido, ctx, situacao) {
    const problemas = [];
    const avisos = [];
    const clienteId = n(pedido.cliente_id);
    if (!clienteId) throw new Pendencia('O pedido da Mercos não tem cliente');
    const clienteMercos = await ctx.http.get(ctx.empresa, `/clientes/${clienteId}`);
    const dadosCli = conversao.dadosCliente(clienteMercos || {}, pedido);
    dadosCli.mercos_id = clienteId;
    const existente = await acharCliente(conf, clienteId, dadosCli.doc);
    if (!existente && !dadosCli.doc) problemas.push(`Cliente ${clienteId} da Mercos (${dadosCli.nome || 'sem nome'}) sem CPF/CNPJ válido: corrija o cadastro na Mercos`);
    if (!existente && !dadosCli.nome) problemas.push(`Cliente ${clienteId} da Mercos sem razão social`);

    const criador = await colaboradorMercos(pedido.criador_id, conf.empresaId);
    const vendedorNovo = sim(conf, 'vendedor_que_cadastrou') ? criador : 0;
    let vendedor;
    if (sim(conf, 'vendedor_do_cliente')) {
        vendedor = existente ? n(existente.vendedor) : vendedorNovo;
        if (!vendedor) problemas.push(`Sem vendedor: o cliente ${existente ? existente.codigo : `${clienteId} da Mercos`} não tem vendedor ("Vendedor do pedido = vendedor do cliente")`);
    } else {
        vendedor = criador;
        if (!vendedor) problemas.push(`Sem vendedor: ligue o colaborador ao código ${n(pedido.criador_id) || '(vazio)'} da Mercos em Colaboradores > Mais ações > Mercos`);
    }

    let tipoPedido = 0;
    if (n(pedido.tipo_pedido_id)) {
        const t = await vinculado('tipo_pedido', 'TIPO_PEDIDO_ID', conf.empresaId, pedido.tipo_pedido_id);
        tipoPedido = t[0] || 0;
        if (!tipoPedido) avisos.push(`Tipo de pedido ${pedido.tipo_pedido_id} da Mercos sem vínculo: entrou sem tipo de pedido (Tipos de pedido > Mais ações > Mercos)`);
    }
    const compra = n(opcao(conf, 'tipo_pedido_compra_id')) > 0 && tipoPedido === n(opcao(conf, 'tipo_pedido_compra_id'));
    const status = await statusDoPedido(conf, tipoPedido);
    const setor = await setorDoPedido(conf, vendedor, tipoPedido);
    if (!setor) problemas.push(`Sem setor de estoque: configure o setor padrão na integração ou o setor do vendedor ${vendedor || ''} por tipo de pedido (Colaboradores > Mais ações > Mercos)`);

    let formaPagamento = 0;
    if (n(pedido.condicao_pagamento_id)) {
        const f = await vinculado('forma_pagamento', 'FORMA_PAGAMENTO_ID', conf.empresaId, pedido.condicao_pagamento_id);
        formaPagamento = f[0] || 0;
        if (!formaPagamento) {
            formaPagamento = n(opcao(conf, 'forma_pagamento_padrao_id'));
            avisos.push(`Condição de pagamento ${pedido.condicao_pagamento_id}/${texto(pedido.condicao_pagamento)} da Mercos sem vínculo: ${formaPagamento ? 'usada a forma de pagamento padrão' : 'pedido sem forma de pagamento'}`);
        }
    } else formaPagamento = n(opcao(conf, 'forma_pagamento_padrao_id'));
    let tipoRecebimento = 0;
    if (n(pedido.forma_pagamento_id)) {
        const t = await vinculado('tipo_recebimento', 'TIPO_RECEBIMENTO_ID', conf.empresaId, pedido.forma_pagamento_id);
        tipoRecebimento = t[0] || 0;
        if (!tipoRecebimento && n(opcao(conf, 'tipo_recebimento_padrao_id'))) {
            tipoRecebimento = n(opcao(conf, 'tipo_recebimento_padrao_id'));
            avisos.push(`Forma de pagamento ${pedido.forma_pagamento_id} da Mercos sem vínculo: usado o tipo de recebimento padrão`);
        }
    } else tipoRecebimento = n(opcao(conf, 'tipo_recebimento_padrao_id'));
    if (!tipoRecebimento) problemas.push(`Sem tipo de recebimento: ligue a forma de pagamento ${n(pedido.forma_pagamento_id) || ''} da Mercos (Tipos de recebimento > Mais ações > Mercos) ou configure o tipo padrão na integração`);

    let transportadora = 0;
    if (sim(conf, 'transportadora_do_cliente')) {
        transportadora = existente ? n(existente.transportadora) : 0;
        if (!transportadora) avisos.push('Cliente sem transportadora ("Transportadora do pedido = transportadora do cliente"): pedido sem transportadora');
    } else if (n(pedido.transportadora_id)) {
        const t = await vinculado('fornecedor', 'FORNECEDOR_ID', conf.empresaId, pedido.transportadora_id);
        transportadora = t[0] || 0;
        if (!transportadora) avisos.push(`Transportadora ${pedido.transportadora_id}/${texto(pedido.transportadora_nome)} da Mercos sem vínculo: pedido sem transportadora (Fornecedores > Mais ações > Mercos)`);
    }

    const itens = conversao.itens(pedido);
    if (!itens.length) problemas.push('Pedido sem produtos');
    const tabela = await tabelaPadrao(conf);
    const { linhas, problemas: pItens } = await produtosDosItens(conf, itens, tabela);
    problemas.push(...pItens);
    if (problemas.length) throw new Pendencia(problemas);

    const bloqueados = await require('../../precos').bloqueio.conferir(linhas.map((p) => p.produto));
    if (bloqueados.length) throw new Pendencia(bloqueados);

    const v = vendas();
    const entrega = conversao.enderecoEntrega(pedido);
    if (!entrega.endereco && existente) Object.assign(entrega, Object.fromEntries(CAMPOS_ENDERECO.map((c) => [c, existente[c] || ''])));
    const frete = sim(conf, 'frete_campo_extra') ? conversao.freteDosExtras(pedido) : null;
    const prazo = conversao.prazoDosExtras(pedido, opcao(conf, 'campo_extra_prazo_id'));
    const emissao = conversao.data(pedido.data_emissao) || horaLocal().slice(0, 10);
    const cab = {
        FILIAL: n(opcao(conf, 'empresa_pedido_id')) || conf.empresaId, PEDIDO_EMPRESA_ID: conf.empresaId, VENDEDOR: vendedor, SETOR: setor,
        TABELA_PRECO_ID: tabela, TIPO_PEDIDO: tipoPedido, STATUS: status, FORMA_PAGAMENTO: formaPagamento, TRANSPORTADORA: transportadora,
        ...(frete ? { FRETE: frete } : {}), VALOR_FRETE: r2(pedido.valor_frete), DEPART: n(opcao(conf, 'centro_custo_id')),
        ID_INTERNA: `${texto(pedido.numero)}/${n(pedido.id)}`.slice(0, 40), COD_EXTERNO: n(pedido.id), MERCOS: 'S', MARKETPLACE: 'N',
        TRIBUTOS: sim(conf, 'integrar_impostos') ? 'S' : 'N', CONTATO: v.paraLatin1(texto(pedido.contato_nome)).slice(0, 100),
        ...(prazo ? { PREVISAO_ENTREGA: prazo } : {}),
        OBSERVACOES: v.paraLatin1(texto(pedido.observacoes)).slice(0, 60000), OBSERVACOES2: v.paraLatin1(conversao.observacoes2(pedido)).slice(0, 60000),
        ENDERECO_CLI: v.paraLatin1(entrega.endereco || ''), NUMERO_CLI: v.paraLatin1(entrega.numero || ''), COMPLEMENTO_CLI: v.paraLatin1(entrega.complemento || ''),
        BAIRRO_CLI: v.paraLatin1(entrega.bairro || ''), CIDADE_CLI: v.paraLatin1(entrega.cidade || ''), ESTADO_CLI: entrega.estado || '', CEP_CLI: entrega.cep || '',
        CODIGO_IBGE_CLI: await codigoIbge(entrega.cidade, entrega.estado),
    };
    return { situacao, compra, emissao, cab, produtos: linhas, tipoRecebimento, avisos, dadosCli, existente, vendedorNovo };
}

/** Parcelas pela forma de pagamento do SAX (como a gravação do pedido); sem forma, uma parcela na data base. */
async function parcelasDoPedido(cab, total, base, tipoRecebimento, transaction) {
    const regras = require('../../vendas/nota_saida/regras');
    const [forma] = n(cab.FORMA_PAGAMENTO) ? await consultar(`SELECT * FROM ${B('publico')}.cad_fpgt WHERE CODIGO = :c`, { c: n(cab.FORMA_PAGAMENTO) }, transaction) : [];
    if (!forma) return [{ parcela: 1, valor: r2(total), vencimento: base, tipo_receb: tipoRecebimento }];
    const [emp] = await consultar(`SELECT COBRANCA_FRETE AS c FROM ${B('principal')}.empresas WHERE FILIAL = :f`, { f: n(cab.FILIAL) }, transaction).catch(() => []);
    return regras.parcelasDaForma({ total: r2(total), forma, base, cobrancaFrete: n(emp && emp.c), extras: { frete: n(cab.VALOR_FRETE) }, tipo: tipoRecebimento })
        .map((p) => ({ parcela: p.parcela, valor: p.valor, vencimento: p.vencimento, tipo_receb: tipoRecebimento }));
}

// ------------------------------------------------------------------------------------------------- gravação (venda)

async function gravarNovo(conf, pedido, registro, m, ctx) {
    const g = gravacao();
    const v = vendas();
    const cliente = await resolverCliente(conf, m.dadosCli, m.existente, m.vendedorNovo, ctx.req);
    m.cab.CLIENTE = cliente.codigo;
    const quando = v.agora();
    const avisos = [...m.avisos];
    await require('../../../controllers/vendas/pedido_venda_parametros').preencherPadroes({}, {
        cab: m.cab, parcelas: [], os: false, dataCadastro: m.emissao, paraLatin1: v.paraLatin1,
    });
    const erros = [];
    await g.validarCodigos(m.cab, m.produtos, [], [], erros, true);
    if (erros.length) throw new Pendencia(erros);
    const usuario = n(ctx.req && ctx.req.userId);
    const aprovado = m.situacao === 'AI';
    const base = aprovado ? quando.data : m.emissao;

    const codigo = await db().transaction(async (t) => {
        const atual = await registroDo(conf.empresaId, pedido.id, t, true);
        if (atual && n(atual.PEDIDO_ID)) return -n(atual.PEDIDO_ID);
        const [dup] = await consultar(`SELECT CODIGO AS c FROM ${B('principal')}.cad_orca WHERE COD_EXTERNO = :id AND MERCOS = 'S' LIMIT 1`, { id: n(pedido.id) }, t);
        if (dup) return -n(dup.c);
        const imp = await g.calcularImpostos(null, {
            efetivo: m.cab, produtos: m.produtos, servicos: [], transaction: t,
            fiscal: { transacao: 0, presenca: { nfe: 1, indice: 1 }, consumidor: null },
        });
        const totais = { ...g.totais(m.produtos, []), TOTAL_GERAL: r2(imp.totalGeral) };
        const totalMercos = r2(pedido.total);
        if (totalMercos > 0 && Math.abs(totalMercos + r2(pedido.valor_frete) - totais.TOTAL_GERAL) > 0.05 && Math.abs(totalMercos - totais.TOTAL_GERAL) > 0.05) {
            avisos.push(`Total no MaestriaTech (${totais.TOTAL_GERAL.toFixed(2).replace('.', ',')}) diferente do total na Mercos (${totalMercos.toFixed(2).replace('.', ',')}): confira os impostos e as parcelas`);
        }
        const parcelas = await parcelasDoPedido(m.cab, totais.TOTAL_GERAL, base, m.tipoRecebimento, t);
        const id = await g.inserir('cad_orca', {
            TIPO: '1', SITUACAO: m.situacao, DATA_CADASTRO: m.emissao, HORA_CADASTRO: quando.hora,
            ...(aprovado ? { DATA_PEDIDO: quando.data, HORA_PEDIDO: quando.hora, DATA_APROV: quando.data, HORA_APROV: quando.hora } : {}),
            LIG_ID_USUARIO: usuario, TABELA: 'P', QTDE_PARCELAS: parcelas.length, INDICADOR_PRESENCA: 1,
            ...m.cab, ...totais, ...imp.cabecalho, TRANSACAO: 0,
        }, t);
        const errosT = [];
        await g.gravarProdutos(id, m.produtos, m.cab.TABELA_PRECO_ID, t, errosT);
        await g.gravarParcelas(id, parcelas, t, errosT);
        if (errosT.length) throw new Pendencia(errosT);
        await g.gravarImpostosItens(id, imp, t);
        await executar(`INSERT INTO ${B('principal')}.pedido_mercos (PEDIDO_SAX_ID, JSON) VALUES (:id, :json) ON DUPLICATE KEY UPDATE JSON = VALUES(JSON)`,
            { id, json: JSON.stringify(pedido) }, t);
        await marcar(registro.ID, {
            PEDIDO_ID: id, SITUACAO: 'IMPORTADO', PENDENCIA: textoPendencia(avisos), MENSAGEM: avisos.join('\n') || null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
            DATA_ALTERACAO_MERCOS: conversao.dataHora(pedido.ultima_alteracao),
        }, t);
        return id;
    });
    if (codigo < 0) {
        await marcar(registro.ID, { PEDIDO_ID: -codigo, SITUACAO: 'IMPORTADO', DATA_ALTERACAO_MERCOS: conversao.dataHora(pedido.ultima_alteracao) });
        return { resultado: 'sem_mudanca', pedido_id: -codigo };
    }

    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (versao && versao.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(versao.versao).slice(0, 40) });
    const resumoLog = await g.resumoParaLog(codigo).catch(() => null);
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: aprovado ? 'Pedido de venda' : 'Orçamento de venda', registroId: codigo, acao: 'I', depois: resumoLog,
        descricao: `nº ${codigo} incluído pela integração Mercos (pedido ${texto(pedido.numero)} da Mercos)${cliente.criado ? '; cliente cadastrado' : ''}`,
    });
    await depoisDeGravar(conf, codigo, m, cliente).catch((e) => console.error(`[mercos] pendências do pedido ${codigo}:`, e && e.message));
    return { resultado: 'importado', pedido_id: codigo, situacao: m.situacao, cliente_criado: cliente.criado, pendencia: textoPendencia(avisos) };
}

/**
 * Depois de gravar, como o desktop: STATUS_PEDIDO na fila (o desktop envia a situação à Mercos; só com status
 * marcado "Site"), estoque dos itens com "Reenviar o estoque" (setores da integração; como o desktop, só com "Enviar
 * só os itens marcados Site" e produto ativo e marcado) e solicitação de compra do item sem estoque com a opção.
 */
async function depoisDeGravar(conf, codigo, m, cliente) {
    const inserir = (lista) => (lista.length ? executar(`INSERT INTO ${B('principal')}.pendencias_integracao
        (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
        VALUES ${lista.map(() => "(?, ?, 'MERCOS', NOW(), ?, ?, '', 0, '')").join(', ')} ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`,
    lista.flatMap((l) => [l.id, l.objeto, conf.empresaId, PRIORIDADES[l.objeto]])) : null);
    const lista = [];
    const [st] = n(m.cab.STATUS) ? await consultar(`SELECT IFNULL(SITE, 'N') AS site FROM ${B('publico')}.cad_status WHERE CODIGO = :s`, { s: n(m.cab.STATUS) }) : [];
    if (st && String(st.site).toUpperCase() === 'S') lista.push({ id: codigo, objeto: 'STATUS_PEDIDO' });
    if (sim(conf, 'pendencia_estoque') && sim(conf, 'integrar_estoque') && sim(conf, 'somente_site') && conf.id) {
        const produtos = [...new Set(m.produtos.map((p) => p.produto))];
        const linhas = await consultar(`SELECT ps.CODIGO AS id FROM ${B('principal')}.prod_setor ps
            JOIN ${B('principal')}.mercos_setor_estoque s ON s.SETOR_ESTOQUE_ID = ps.SETOR AND s.INTEGRACAO_MERCOS_ID = :integracao
            JOIN ${B('publico')}.cad_prod p ON p.CODIGO = ps.PRODUTO AND IFNULL(p.DESTACAR, 'N') <> 'N' AND IFNULL(p.ATIVO, 'S') <> 'N'
            WHERE ps.PRODUTO IN (:produtos)`, { integracao: conf.id, produtos });
        for (const l of linhas) lista.push({ id: n(l.id), objeto: 'ESTOQUE_PRODUTO' });
    }
    await inserir(lista);
    if (sim(conf, 'solicitacao_compra')) await solicitacoesDeCompra(conf, codigo, m);
}

async function solicitacoesDeCompra(conf, codigo, m) {
    const { getEstoqueReal } = require('../../compras/setor');
    const v = vendas();
    const quando = v.agora();
    const filial = n(m.cab.FILIAL) || conf.empresaId;
    // Data esperada pelos dias para compra (produto, grupo ou parâmetro da empresa), como na tela de solicitações
    const prever = await require('../../../controllers/compra/solicitacao_previsao').previsoes({ filial, produtos: m.produtos.map((p) => p.produto), hoje: String(quando.data).slice(0, 10) });
    for (const p of m.produtos) {
        const saldo = Number(await getEstoqueReal(p.produto, m.cab.SETOR, m.cab.FILIAL, 'S')) || 0;
        if (saldo - p.quantidade > 0) continue;
        const quantidade = saldo <= 0 ? p.quantidade : Math.abs(saldo - p.quantidade) + 1;
        await executar(`INSERT INTO ${B('principal')}.solic_compra (DATA, FILIAL, SOLICITANTE, PRODUTO, QUANTIDADE, OBSERVACAO, SITUACAO, GERACAO, DATA_EXPEC_RECEB, DATA_PREVISTA, LIG_ID_COTACAO)
            VALUES (:data, :filial, :solicitante, :produto, :quantidade, CONVERT(:obs USING latin1), 'W', 'A', :prevista, :prevista, 0)`, {
            prevista: prever.produto(p.produto).data, data: quando.data, filial, solicitante: n(m.cab.VENDEDOR), produto: p.produto, quantidade,
            obs: v.paraLatin1(`Solicitação gerada pela integração Mercos. Pedido ${codigo}`),
        });
    }
}

// ------------------------------------------------------------------------------------------------- gravação (compra)

/** Fornecedor do cliente: o ligado (FORNECEDOR_COPIA_ID), o de mesmo CPF/CNPJ ou um novo copiado do cliente. */
async function fornecedorDoCliente(clienteCodigo, t) {
    const [c] = await consultar(`SELECT CODIGO, NOME, APELIDO, CPF, RG, ENDERECO, NUMERO, COMPLEMENTO, BAIRRO, CIDADE, ESTADO, CEP, COD_CIDADE_IBGE,
            TELEFONE_COM, CELULAR, EMAIL, IFNULL(FORNECEDOR_COPIA_ID, 0) AS FORNECEDOR_COPIA_ID FROM ${B('publico')}.cad_clie WHERE CODIGO = :c FOR UPDATE`, { c: clienteCodigo }, t);
    if (!c) throw new Pendencia(`Cliente ${clienteCodigo} não encontrado`);
    if (n(c.FORNECEDOR_COPIA_ID)) {
        const [f] = await consultar(`SELECT CODIGO AS c FROM ${B('publico')}.cad_forn WHERE CODIGO = :f`, { f: n(c.FORNECEDOR_COPIA_ID) }, t);
        if (f) return { codigo: n(f.c), criado: false };
    }
    const doc = conversao.digitos(c.CPF);
    if (doc.length === 11 || doc.length === 14) {
        const [f] = await consultar(`SELECT CODIGO AS c FROM ${B('publico')}.cad_forn WHERE REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '/', ''), '-', '') = :doc
            ORDER BY IF(ATIVO = 'S', 0, 1), CODIGO LIMIT 1`, { doc }, t);
        if (f) {
            await executar(`UPDATE ${B('publico')}.cad_clie SET FORNECEDOR_COPIA_ID = :f WHERE CODIGO = :c`, { f: n(f.c), c: clienteCodigo }, t);
            return { codigo: n(f.c), criado: false };
        }
    }
    const [r] = await db().query(`INSERT INTO ${B('publico')}.cad_forn (RAZAO_SOCIAL, NOME_FANTASIA, FIS_JUR, CNPJ, INSCRICAO, ENDERECO, NUMERO, COMPLEMENTO, BAIRRO,
            CIDADE, ESTADO, CEP, COD_CIDADE_IBGE, TELEFONE, CELULAR, EMAIL, ATIVO, DATA_CADASTRO, CLIENTE_COPIA_ID, OBSERVACOES)
        VALUES (:nome, :apelido, :fj, :cpf, :rg, :endereco, :numero, :complemento, :bairro, :cidade, :estado, :cep, :ibge, :telefone, :celular, :email, 'S', CURDATE(), :codigo, '')`, { replacements: {
        nome: texto(c.NOME).slice(0, 100), apelido: texto(c.APELIDO || c.NOME).slice(0, 100), fj: doc.length === 14 ? 'J' : 'F', cpf: c.CPF || '', rg: c.RG || '',
        endereco: c.ENDERECO || '', numero: c.NUMERO || '', complemento: c.COMPLEMENTO || '', bairro: c.BAIRRO || '', cidade: c.CIDADE || '', estado: c.ESTADO || '',
        cep: c.CEP || '', ibge: n(c.COD_CIDADE_IBGE), telefone: c.TELEFONE_COM || '', celular: c.CELULAR || '', email: c.EMAIL || '', codigo: clienteCodigo,
    }, transaction: t, type: QueryTypes.INSERT });
    const codigo = n(r);
    await executar(`UPDATE ${B('publico')}.cad_clie SET FORNECEDOR_COPIA_ID = :f WHERE CODIGO = :c`, { f: codigo, c: clienteCodigo }, t);
    return { codigo, criado: true };
}

/** Pedido da Mercos com o tipo "pedido de compra": orçamento de compra em aberto (cad_comp), como o desktop. */
async function gravarCompra(conf, pedido, registro, m, ctx) {
    const compra = require('../../../controllers/compra/orcamento_compra');
    const cliente = await resolverCliente(conf, m.dadosCli, m.existente, m.vendedorNovo, ctx.req);
    const usuario = n(ctx.req && ctx.req.userId);
    const resultado = await db().transaction(async (t) => {
        const atual = await registroDo(conf.empresaId, pedido.id, t, true);
        if (atual && n(atual.PEDIDO_COMPRA_ID)) return { ja: n(atual.PEDIDO_COMPRA_ID) };
        const [dup] = await consultar(`SELECT CODIGO AS c FROM ${B('principal')}.cad_comp WHERE CODIGO_EXTERNO = :id AND MERCOS = 'S' LIMIT 1`, { id: n(pedido.id) }, t);
        if (dup) return { ja: n(dup.c) };
        const fornecedor = await fornecedorDoCliente(cliente.codigo, t);
        const totalProdutos = r2(m.produtos.reduce((s, p) => s + p.bruto - p.desconto, 0));
        const total = r2(totalProdutos + n(m.cab.VALOR_FRETE));
        const parcelas = await parcelasDoPedido(m.cab, total, m.emissao, m.tipoRecebimento, t);
        const frete = m.cab.FRETE || (n(m.cab.VALOR_FRETE) > 0 ? 'C' : 'S');
        const preparado = await compra.interno.montarOrcamento({
            filial: m.cab.FILIAL, fornecedor: fornecedor.codigo, comprador: m.cab.VENDEDOR, setor: m.cab.SETOR, centro_custo: m.cab.DEPART,
            status: m.cab.STATUS || null, forma_pagamento: m.cab.FORMA_PAGAMENTO, tipo_recebimento: m.tipoRecebimento, tipo_frete: frete,
            valor_frete: n(m.cab.VALOR_FRETE), contato: texto(pedido.contato_nome).slice(0, 20), observacoes: texto(pedido.observacoes).slice(0, 5000),
            itens: m.produtos.map((p) => ({ produto: p.produto, item_unidade: p.unidade ? p.unidade.item : 0, quantidade: p.quantidade, unitario: p.unitario, desconto: p.desconto })),
            parcelas: parcelas.map((p) => ({ vencimento: p.vencimento, valor: p.valor })),
        }, { unitarioZero: true });
        if (preparado.erros.length) throw new Pendencia(preparado.erros);
        const id = await compra.inclusao.gravar(preparado, usuario, t);
        await executar(`UPDATE ${B('principal')}.cad_comp SET MERCOS = 'S', CODIGO_EXTERNO = :ext, IDENTIFICACAO_INTERNA = :interna, TIPO_PEDIDO = :tipo,
                TRANSPORTADORA = :transp, TRIBUTOS = :trib, DATA_CADASTRO = :emissao, OBSERVACOES2 = :obs2 WHERE CODIGO = :id`, {
            ext: n(pedido.id), interna: m.cab.ID_INTERNA.slice(0, 30), tipo: n(m.cab.TIPO_PEDIDO), transp: n(m.cab.TRANSPORTADORA), trib: m.cab.TRIBUTOS,
            emissao: m.emissao, obs2: Buffer.from(m.cab.OBSERVACOES2 || '', 'latin1'), id,
        }, t);
        await executar(`INSERT INTO ${B('principal')}.pedido_compra_mercos (PEDIDO_SAX_ID, JSON) VALUES (:id, :json) ON DUPLICATE KEY UPDATE JSON = VALUES(JSON)`,
            { id, json: JSON.stringify(pedido) }, t);
        await marcar(registro.ID, {
            PEDIDO_COMPRA_ID: id, SITUACAO: 'IMPORTADO', PENDENCIA: textoPendencia(m.avisos), MENSAGEM: m.avisos.join('\n') || null, TENTATIVAS: 0, PROXIMA_TENTATIVA: null,
            DATA_ALTERACAO_MERCOS: conversao.dataHora(pedido.ultima_alteracao),
        }, t);
        return { id, fornecedor, preparado };
    });
    if (resultado.ja) {
        await marcar(registro.ID, { PEDIDO_COMPRA_ID: resultado.ja, SITUACAO: 'IMPORTADO', DATA_ALTERACAO_MERCOS: conversao.dataHora(pedido.ultima_alteracao) });
        return { resultado: 'sem_mudanca', pedido_compra_id: resultado.ja };
    }
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...compra.inclusao.LOG, registroId: resultado.id, acao: 'I', antes: null,
        depois: { fornecedor: resultado.fornecedor.codigo, total: resultado.preparado.dados.totalGeral, mercos: `${texto(pedido.numero)}/${n(pedido.id)}` },
        descricao: `nº ${resultado.id} incluído pela integração Mercos (pedido ${texto(pedido.numero)} da Mercos, tipo pedido de compra)`
            + `${cliente.criado ? '; cliente cadastrado' : ''}${resultado.fornecedor.criado ? '; fornecedor copiado do cliente' : ''}`,
    });
    return { resultado: 'importado', pedido_compra_id: resultado.id, situacao: 'EA', cliente_criado: cliente.criado, pendencia: textoPendencia(m.avisos) };
}

// ------------------------------------------------------------------------------------------------- pedido já no SAX

/** Pedido já gravado (pela web ou pelo desktop): liga a linha de controle a ele. */
async function adotarExistente(conf, pedido, registro) {
    const [o] = await consultar(`SELECT CODIGO AS c FROM ${B('principal')}.cad_orca WHERE COD_EXTERNO = :id AND MERCOS = 'S' ORDER BY CODIGO DESC LIMIT 1`, { id: n(pedido.id) });
    if (o) {
        await marcar(registro.ID, { PEDIDO_ID: n(o.c), SITUACAO: 'IMPORTADO', PENDENCIA: null, MENSAGEM: 'Pedido já gravado no MaestriaTech (importado antes)', TENTATIVAS: 0, PROXIMA_TENTATIVA: null });
        const versao = await require('../../vendas/pedido_versao').calcular(n(o.c)).catch(() => null);
        if (versao && versao.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(versao.versao).slice(0, 40) });
        return { ...registro, PEDIDO_ID: n(o.c), SITUACAO: 'IMPORTADO', VERSAO_PEDIDO: versao && versao.versao ? String(versao.versao).slice(0, 40) : null };
    }
    const [c] = await consultar(`SELECT CODIGO AS c FROM ${B('principal')}.cad_comp WHERE CODIGO_EXTERNO = :id AND MERCOS = 'S' ORDER BY CODIGO DESC LIMIT 1`, { id: n(pedido.id) });
    if (c) {
        await marcar(registro.ID, { PEDIDO_COMPRA_ID: n(c.c), SITUACAO: 'IMPORTADO', PENDENCIA: null, MENSAGEM: 'Pedido de compra já gravado no MaestriaTech (importado antes)', TENTATIVAS: 0, PROXIMA_TENTATIVA: null });
        return { ...registro, PEDIDO_COMPRA_ID: n(c.c), SITUACAO: 'IMPORTADO' };
    }
    return null;
}

async function marcarAviso(registro, pedido, aviso) {
    await marcar(registro.ID, { SITUACAO: 'IMPORTADO', PENDENCIA: textoPendencia([aviso]), MENSAGEM: aviso, DATA_ALTERACAO_MERCOS: conversao.dataHora(pedido.ultima_alteracao) });
    return { resultado: 'pendencia', pedido_id: n(registro.PEDIDO_ID) || null, pendencia: aviso };
}
async function marcarImportado(registro, pedido) {
    await marcar(registro.ID, { SITUACAO: 'IMPORTADO', DATA_ALTERACAO_MERCOS: conversao.dataHora(pedido.ultima_alteracao) });
    return { resultado: 'sem_mudanca', pedido_id: n(registro.PEDIDO_ID) || null };
}

/** Orçamento (EA) importado que virou pedido na Mercos: aprovado, com o status de conversão da empresa. */
async function aprovarNoSax(conf, pedido, registro, ctx) {
    const v = vendas();
    const codigo = n(registro.PEDIDO_ID);
    const r = await v.registroParaAcao(codigo);
    if (!r) return marcarAviso(registro, pedido, `Virou pedido na Mercos, mas o orçamento ${codigo} não existe mais no MaestriaTech`);
    if (r.situacao !== 'EA' || !sim(conf, 'atualizar_orcamento') || conf.pedidosComo === 'ORCAMENTO') return marcarImportado(registro, pedido);
    const versao = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (!versao || !registro.VERSAO_PEDIDO || versao.versao !== registro.VERSAO_PEDIDO) {
        return marcarAviso(registro, pedido, `Virou pedido na Mercos, mas o orçamento ${codigo} foi alterado no MaestriaTech depois da importação: aprove-o pela tela de Orçamentos`);
    }
    const quando = v.agora();
    const ok = await db().transaction(async (t) => {
        const atual = await v.registroParaAcao(codigo, t);
        if (!atual || atual.situacao !== 'EA') return false;
        await v.executar(`UPDATE ${B('principal')}.cad_orca SET SITUACAO = 'AI', DATA_PEDIDO = :data, HORA_PEDIDO = :hora, DATA_APROV = :data, HORA_APROV = :hora
            WHERE CODIGO = :codigo AND SITUACAO = 'EA'`, { data: quando.data, hora: quando.hora, codigo }, t);
        await marcar(registro.ID, { SITUACAO: 'IMPORTADO', PENDENCIA: null, DATA_ALTERACAO_MERCOS: conversao.dataHora(pedido.ultima_alteracao) }, t);
        return true;
    });
    if (!ok) return marcarImportado(registro, pedido);
    const [emp] = await consultar(`SELECT IFNULL(e.STATUS_PEDIDO_ORCAMENTO_PEDIDO, 0) AS s FROM ${B('principal')}.empresas e
        JOIN ${B('principal')}.cad_orca o ON o.FILIAL = e.FILIAL WHERE o.CODIGO = :codigo`, { codigo }).catch(() => []);
    if (emp && n(emp.s)) await v.trocarStatus(reqSistema(ctx.req), codigo, n(emp.s), { verificarAcesso: false, apelido: 'MERCOS', origem: 'Integração Mercos' }).catch(() => null);
    const nova = await require('../../vendas/pedido_versao').calcular(codigo).catch(() => null);
    if (nova && nova.versao) await marcar(registro.ID, { VERSAO_PEDIDO: String(nova.versao).slice(0, 40) });
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: 'Pedido de venda', registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES.EA, data_pedido: '' }, depois: { situacao: v.SITUACOES.AI, data_pedido: v.dataBr(quando.data) },
        descricao: `nº ${codigo} aprovado pela integração Mercos: pedido ${texto(pedido.numero)} virou pedido na Mercos`,
    });
    return { resultado: 'aprovado', pedido_id: codigo };
}

/** Cancelado na Mercos: cancela no SAX o que não foi faturado nem separado; senão, pendência. */
async function cancelarNoSax(conf, pedido, registro, ctx) {
    const v = vendas();
    const codigo = n(registro.PEDIDO_ID);
    if (!sim(conf, 'atualizar_cancelado')) return marcarAviso(registro, pedido, `Cancelado na Mercos: cancele o pedido ${codigo} no MaestriaTech (a opção "Cancelar no MaestriaTech o pedido cancelado na Mercos" está desligada)`);
    const quando = v.agora();
    const r = await db().transaction(async (t) => {
        const atual = await v.registroParaAcao(codigo, t);
        if (!atual) return { aviso: `Cancelado na Mercos, mas o pedido ${codigo} não existe mais no MaestriaTech` };
        if (['CA', 'RE'].includes(atual.situacao)) return { ja: true };
        if (!['EA', 'AI', 'AP'].includes(atual.situacao) || n(atual.faturado) > 0) {
            return { aviso: `Cancelado na Mercos, mas o pedido ${codigo} já foi faturado no MaestriaTech: cancele ou devolva a nota fiscal e cancele o pedido` };
        }
        if ((atual.separacao && atual.separacao !== 'N') || n(atual.separado) > 0) {
            return { aviso: `Cancelado na Mercos, mas o pedido ${codigo} já teve produtos separados no MaestriaTech: estorne a separação e cancele o pedido` };
        }
        await v.executar(`UPDATE ${B('principal')}.cad_orca SET SITUACAO = 'CA', DATA_CANCELAMENTO = :data WHERE CODIGO = :codigo AND SITUACAO IN ('EA', 'AI', 'AP')`,
            { data: quando.data, codigo }, t);
        await v.gravarObservacao(codigo, n(ctx.req && ctx.req.userId), `Motivo do cancelamento : pedido ${texto(pedido.numero)} cancelado na Mercos`, quando, t);
        await marcar(registro.ID, { SITUACAO: 'CANCELADO', PENDENCIA: null, DATA_ALTERACAO_MERCOS: conversao.dataHora(pedido.ultima_alteracao) }, t);
        return { cancelado: true, antes: atual };
    });
    if (r.aviso) return marcarAviso(registro, pedido, r.aviso);
    if (r.ja) {
        await marcar(registro.ID, { SITUACAO: 'CANCELADO', DATA_ALTERACAO_MERCOS: conversao.dataHora(pedido.ultima_alteracao) });
        return { resultado: 'sem_mudanca', pedido_id: codigo };
    }
    await require('../../../utils/auditoria').registrar(reqSistema(ctx.req), {
        ...v.LOG, entidade: v.entidade(r.antes), registroId: codigo, acao: 'A',
        antes: { situacao: v.SITUACOES[r.antes.situacao], motivo: '' },
        depois: { situacao: v.SITUACOES.CA, data_cancelamento: v.dataBr(quando.data), motivo: `Pedido ${texto(pedido.numero)} cancelado na Mercos` },
        descricao: `nº ${codigo} cancelado pela integração Mercos (cancelado na Mercos)`,
    });
    return { resultado: 'cancelado', pedido_id: codigo };
}

// ------------------------------------------------------------------------------------------------- um pedido

/**
 * Um pedido da Mercos (objeto de GET /v2/pedidos). ctx: { http, empresa, req, forcar }.
 * Devolve { resultado: importado | aprovado | cancelado | pendencia | erro | sem_mudanca | ignorado, ... }.
 */
async function processarPedido(conf, pedido, ctx = {}) {
    let registro = await registrarLeitura(conf, pedido);
    const alteradoEm = conversao.dataHora(pedido.ultima_alteracao);
    if (!ctx.forcar && ['IMPORTADO', 'CANCELADO', 'DESCARTADO'].includes(registro.SITUACAO) && registro.DATA_ALTERACAO_MERCOS && registro.DATA_ALTERACAO_MERCOS === alteradoEm) {
        return { resultado: 'sem_mudanca', pedido_id: n(registro.PEDIDO_ID) || null };
    }
    if (registro.SITUACAO === 'DESCARTADO' && !ctx.forcar) return { resultado: 'ignorado' };
    if (!ctx.forcar && registro.SITUACAO === 'COM_ERRO' && registro.DATA_ALTERACAO_MERCOS === alteradoEm && registro.PODE_TENTAR !== 'S') {
        return { resultado: 'sem_mudanca', pedido_id: null };
    }
    const status = conversao.statusMercos(pedido);
    try {
        if (!n(registro.PEDIDO_ID) && !n(registro.PEDIDO_COMPRA_ID)) registro = (await adotarExistente(conf, pedido, registro)) || registro;
        if (n(registro.PEDIDO_COMPRA_ID)) return await marcarImportado(registro, pedido);
        if (n(registro.PEDIDO_ID)) {
            const [o] = await consultar(`SELECT SITUACAO AS s FROM ${B('principal')}.cad_orca WHERE CODIGO = :c`, { c: n(registro.PEDIDO_ID) });
            if (o && ['FI', 'FP'].includes(o.s)) return await marcarImportado(registro, pedido);
            if (status === 'CANCELADO') return await cancelarNoSax(conf, pedido, registro, ctx);
            if (status === 'PEDIDO') return await aprovarNoSax(conf, pedido, registro, ctx);
            return await marcarImportado(registro, pedido);
        }
        if (status === 'CANCELADO') {
            await marcar(registro.ID, { SITUACAO: 'CANCELADO', PENDENCIA: null, PROXIMA_TENTATIVA: null, MENSAGEM: 'Cancelado na Mercos antes de entrar no MaestriaTech', DATA_ALTERACAO_MERCOS: alteradoEm });
            return { resultado: 'cancelado', pedido_id: null };
        }
        const situacao = conversao.situacaoSax(status, conf);
        if (!situacao) {
            await marcar(registro.ID, {
                SITUACAO: 'AGUARDANDO', PENDENCIA: null, PROXIMA_TENTATIVA: null, DATA_ALTERACAO_MERCOS: alteradoEm,
                MENSAGEM: `${STATUS_MERCOS[status] || 'Situação'} da Mercos não é importado pela configuração da integração ("Importar os ${status === 'ORCAMENTO' ? 'orçamentos' : 'pedidos'}" desligado)`,
            });
            return { resultado: 'ignorado' };
        }
        const m = await montar(conf, pedido, ctx, situacao);
        return m.compra ? await gravarCompra(conf, pedido, registro, m, ctx) : await gravarNovo(conf, pedido, registro, m, ctx);
    } catch (erro) {
        if (!(erro instanceof Pendencia)) console.error(`[mercos] pedido ${pedido.numero}/${pedido.id}:`, erro && erro.message);
        registro = (await registroDo(conf.empresaId, pedido.id)) || registro;
        if (n(registro.PEDIDO_ID) || n(registro.PEDIDO_COMPRA_ID)) return marcarAviso(registro, pedido, erro instanceof Pendencia ? erro.message : `Erro: ${erro.message}`);
        return registrarErro(registro, pedido, erro);
    }
}

// ------------------------------------------------------------------------------------------------- importação

function novoResumo() {
    return { lidos: 0, importados: 0, aprovados: 0, cancelados: 0, com_pendencia: 0, com_erro: 0, com_aviso: 0, sem_mudanca: 0, ignorados: 0, mensagens: [] };
}
function contar(resumo, r, numero) {
    resumo.lidos += 1;
    const chave = { importado: 'importados', aprovado: 'aprovados', cancelado: 'cancelados', pendencia: 'com_pendencia', erro: 'com_erro', sem_mudanca: 'sem_mudanca', ignorado: 'ignorados' }[r.resultado];
    if (chave) resumo[chave] += 1;
    // importado, mas com algo que usou o padrão (tipo de pedido, condição, transportadora sem vínculo) ou total diferente
    if (r.resultado === 'importado' && r.pendencia) resumo.com_aviso += 1;
    if ((r.resultado === 'erro' || r.resultado === 'pendencia') && resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${numero}: ${r.pendencia}`);
}

function contexto(conf, { req = null, http = null } = {}) {
    const configuracao = require('./configuracao');
    if (!configuracao.acessoCompleto(conf)) throw new ErroImportacao('Configure o endereço e os tokens de acesso da Mercos desta empresa (Parâmetros da Integração Mercos).');
    return { http: http || require('./cliente').criarCliente(), empresa: configuracao.paraCliente(conf), req };
}

/** Importa os pedidos alterados na Mercos (rotina ou "Sincronizar agora"). opcoes: { req, http (testes), agora }. */
async function importar(conf, { req = null, http = null, agora = null } = {}) {
    if (!conf || !conf.ativo) throw new ErroImportacao('A integração Mercos desta empresa está desligada.');
    if (conf.processadoPor !== 'WEB') throw new ErroImportacao('Os pedidos desta empresa são importados pelo MaestriaTech desktop. Para importar pelo MaestriaTech, escolha "MaestriaTech" em "Quem processa" nos parâmetros da integração.');
    if (!['importar_pedidos', 'importar_orcamentos', 'atualizar_orcamento', 'atualizar_cancelado'].some((c) => sim(conf, c))) {
        throw new ErroImportacao('Nenhuma opção de importação está marcada (pedidos, orçamentos, aprovação ou cancelamento) nos parâmetros da integração.');
    }
    const chave = `${prefixo()}:${conf.empresaId}`;
    if (emAndamento.has(chave)) throw new ErroImportacao('A importação de pedidos desta empresa já está em andamento. Aguarde alguns instantes.');
    emAndamento.add(chave);
    const resumo = novoResumo();
    try {
        const ctx = contexto(conf, { req, http });
        const inicio = agora || horaLocal();
        const ultima = opcao(conf, 'ler_pedidos_desde');
        const desde = ultima ? menosMinutos(ultima, FOLGA_MINUTOS) : menosMinutos(inicio, DIAS_INICIAIS * 1440);
        const { registros } = await ctx.http.listar(ctx.empresa, '/pedidos', { alteradoApos: desde, v2: true });
        const pedidos = registros.filter((p) => p && n(p.id)).sort((a, b) => (texto(a.ultima_alteracao) < texto(b.ultima_alteracao) ? -1 : 1));
        let maior = null;
        for (const pedido of pedidos) {
            contar(resumo, await processarPedido(conf, pedido, ctx), texto(pedido.numero) || pedido.id);
            const d = conversao.dataHora(pedido.ultima_alteracao);
            if (d && (!maior || d > maior)) maior = d;
        }
        await executar(`UPDATE ${B('principal')}.integracao_mercos SET DATA_ULTIMA_INTEGRACAO_PEDIDO = NOW()
            ${maior ? ', DATA_HORA_PEDIDO_MERCOS = IF(DATA_HORA_PEDIDO_MERCOS IS NULL OR DATA_HORA_PEDIDO_MERCOS < :maior, :maior, DATA_HORA_PEDIDO_MERCOS)' : ''}
            WHERE ID = :id`, { maior, id: conf.id });
        // Novas tentativas dos pedidos com erro (sem mudança na Mercos não voltam na leitura incremental)
        const repetir = await consultar(`SELECT MERCOS_ID AS id, NUMERO AS numero FROM ${T_CONTROLE()}
            WHERE EMPRESA_ID = :empresa AND SITUACAO = 'COM_ERRO' AND TENTATIVAS < :max AND PROXIMA_TENTATIVA IS NOT NULL AND PROXIMA_TENTATIVA <= NOW()
            ORDER BY PROXIMA_TENTATIVA LIMIT 50`, { empresa: conf.empresaId, max: MAX_TENTATIVAS });
        for (const l of repetir) {
            if (pedidos.some((p) => n(p.id) === n(l.id))) continue;
            try {
                const pedido = await ctx.http.get(ctx.empresa, `/pedidos/${n(l.id)}`, { v2: true });
                contar(resumo, await processarPedido(conf, pedido, { ...ctx, forcar: true }), l.numero || l.id);
            } catch (erro) {
                if (resumo.mensagens.length < 20) resumo.mensagens.push(`Pedido ${l.numero || l.id}: ${erro.message}`);
            }
        }
        return resumo;
    } finally {
        emAndamento.delete(chave);
    }
}

/** Reprocessa linhas da tabela de controle (da mesma empresa), lendo cada pedido de novo na Mercos. */
async function reprocessar(conf, registros, { req = null, http = null } = {}) {
    const ctx = { ...contexto(conf, { req, http }), forcar: true };
    const resultados = [];
    for (const reg of registros) {
        await marcar(reg.ID, { TENTATIVAS: 0, PROXIMA_TENTATIVA: null, USUARIO_ID: n(req && req.userId) || null });
        try {
            const pedido = await ctx.http.get(ctx.empresa, `/pedidos/${n(reg.MERCOS_ID)}`, { v2: true });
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
            if (r.lidos) console.log(`[mercos] empresa ${conf.empresaId}: ${r.lidos} pedido(s) lido(s), ${r.importados} importado(s), ${r.com_erro} com erro`);
        } catch (erro) {
            if (!(erro instanceof ErroImportacao)) console.error(`[mercos] pedidos da empresa ${conf.empresaId}:`, erro.message);
        }
    }
}

module.exports = {
    importar, reprocessar, processarPedido, montar, resolverCliente, produtosDosItens, fornecedorDoCliente, rotina,
    Pendencia, ErroImportacao, SITUACOES, STATUS_MERCOS, MAX_TENTATIVAS, ESPERAS_MINUTOS, FOLGA_MINUTOS, DIAS_INICIAIS, PRIORIDADES, textoPendencia,
};
