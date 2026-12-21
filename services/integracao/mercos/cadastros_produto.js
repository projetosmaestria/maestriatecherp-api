const { QueryTypes } = require('sequelize');

/*
 * Integração Mercos — cadastros de produto enviados pela fila (etapa 4; docs/integracao_mercos/decisoes.md, "Etapa 4").
 * Corpos, caminhos e regras do desktop (uIntegracaoMercos.pas: integrarProduto, excluirProdutos, integrarGrupoProduto,
 * integrarSubGrupoProduto, excluirGrupoSubGrupo, integrarTabelaPreco, excluirTabelaPreco, integrarCaracteristicaGrade;
 * filtros de InserePendenciaIntegracaoMercos, uFuncoesIntegracoes.pas; códigos pelo SKU: TFrmParametroMercos
 * .sbIntegrarIDprodutosClick). O envio olha o ESTADO ATUAL do registro.
 *
 * PRODUTO (ID_OBJETO = produto): POST /produtos (código devolvido no cabeçalho MeusPedidosID, gravado em
 *   publico.produto_mercos_ids da empresa com a unidade) ou PUT /produtos/{código} para cada código que o produto já
 *   tem na empresa (um por unidade). Sem nenhum código, cria um só, na unidade padrão de saída (ou na primeira, com
 *   "Unidades de medida enviadas" = todas), como o desktop. Corpo (o que o desktop manda hoje):
 *   { nome, codigo: "<produto>-<sigla>", saldo_estoque, preco_tabela }. Nome: a descrição (100), com "/marca" e
 *   " - identificação 1" quando os parâmetros pedem. Saldo: a soma dos setores da integração (a mesma conta do envio de
 *   estoque, estoque_preco.js), × FATOR_QTDE fora da unidade padrão, truncado. Preço: o da tabela padrão da integração
 *   (mercos_tabela_preco.PADRAO = 'S'), pelo serviço de preços, × FATOR_VAL fora da unidade padrão.
 *   Depois do envio, como o desktop, os códigos antigos do produto em produtos_mercos_exclusao (EXCLUIDO = 'N') são
 *   excluídos na Mercos: GET /produtos/{código} para o nome e o preço e PUT { nome, preco_tabela, excluido: true }.
 *   Só vai com "Somente sincronizar itens com o campo Site" marcado, produto ativo, com "Site" (DESTACAR <> 'N') e
 *   "Enviar os produtos" marcado. Como o corpo leva o saldo, espera a leitura dos pedidos em dia (como o estoque).
 *   VALOR = código da Mercos: exclusão daquele código (produto excluído no SAX), sem depender do cadastro.
 * GRUPO_PRODUTO (ID_OBJETO = cad_pgru.CODIGO) e SUBGRUPO_PRODUTO (ID_OBJETO = subgrupos.ID): POST /categorias
 *   { nome } / { nome, categoria_pai_id } (código em MERCOS_ID do grupo/subgrupo) ou PUT /categorias/{código}. Só os
 *   marcados "Site" (NO_SITE). VALOR = código: GET /categorias/{código} e PUT { nome, excluido: true }.
 * TABELA_PRECO (ID_OBJETO = tab_precos.CODIGO): POST /tabelas_preco { nome, tipo: "P" } (código em tab_precos.MERCOS_ID)
 *   ou PUT /tabelas_preco/{código}. Só a marcada "Site". VALOR = código: PUT { nome, tipo: "P", excluido: true }.
 * CARACTERISTICA_GRADE (ID_OBJETO = carac_grade.CODIGO): POST /variacoes { nome, ordem, itens_variacao: [{ nome }] }
 *   (código no "id" da resposta, gravado em carac_grade.MERCOS_ID) ou PUT /variacoes/{código} { id, nome, ordem,
 *   itens_variacao: [{ id, nome, cor? }] } (cor = valor reduzido na característica "COR"); depois GET /variacoes/{código}
 *   e grava o código de cada item (item_caracteristica_grade_mercos), achado pelo código ou pelo nome. Só a marcada "Site".
 *
 * Códigos de grupo, subgrupo, tabela, característica e itens: por EMPRESA (codigos.js, publico.mercos_codigo_empresa);
 *   o código do desktop (coluna MERCOS_ID do cadastro) é adotado quando a base usa uma conta Mercos só ou, com contas
 *   diferentes, depois de conferido na Mercos da empresa (GET do código com o mesmo nome). Os códigos antigos de produto
 *   (produtos_mercos_exclusao, gravados só pelo desktop, sem empresa) só são excluídos com uma conta só.
 *
 * Diferenças conscientes em relação ao desktop (docs/integracao_mercos/decisoes.md):
 *   - subgrupo cujo grupo ainda não tem código: aguarda se o grupo está na fila, senão erro claro (o desktop mandava
 *     categoria_pai_id "0");
 *   - item novo da variação vai sem "id" no PUT (o desktop mandava id 0) e a leitura dos itens usa "/" (o desktop usava
 *     "\" no endereço);
 *   - unidade 0/sem unidade no código conta como a unidade padrão de saída (como o envio de estoque e preço);
 *   - a marca só entra no nome quando o produto tem marca (o desktop acrescentava "/" mesmo sem marca);
 *   - preço × FATOR_VAL fora da unidade padrão (o desktop mandava o preço da unidade padrão em todas; o envio de preço
 *     da etapa 3 já multiplica);
 *   - erro em qualquer unidade vira erro da pendência (o desktop guardava só o resultado da última unidade).
 * O desktop tem integrarProdutoGrade (corpo completo, com variações), mas não a chama em lugar nenhum: o produto com
 * grade vai como os demais.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const sim = (conf, campo) => String(conf.valores && conf.valores[campo]).toUpperCase() === 'S';

/** Prioridade da pendência no desktop (posição do objeto na lista de InserePendenciaIntegracaoMercos + 1). */
const PRIORIDADES = { TABELA_PRECO: 2, CARACTERISTICA_GRADE: 10, GRUPO_PRODUTO: 11, SUBGRUPO_PRODUTO: 12, PRODUTO: 13 };
const LIMITE_NOME = 100;
/** Espera antes de ler os itens da variação criada (o desktop esperava 5 s). Os testes trocam. */
const config = { esperaVariacaoMs: 5000, esperar: (ms) => new Promise((r) => setTimeout(r, ms)) };

const nada = (mensagem) => ({ ok: true, nada: true, mensagem });
const aguardar = (mensagem) => ({ ok: false, aguardar: true, mensagem });
const definitivo = (mensagem) => ({ ok: false, definitivo: true, mensagem });
const empresaMercos = (conf) => require('./configuracao').paraCliente(conf);
const naoExiste = (erro) => erro && Number(erro.statusMercos) === 404;
const codigosEmpresa = () => require('./codigos');

/** Código da Mercos do registro na empresa do contexto (sem empresa no contexto: nenhum). */
async function codigoDaEmpresa(ctx, objeto, registro, nome) {
    if (!ctx || ctx.empresa === undefined) return '';
    const conferir = ctx.conferir ? (codigo) => ctx.conferir(codigo, nome) : null;
    return codigosEmpresa().codigo(ctx.empresa, objeto, registro, { conferir });
}

/** Caminho na Mercos de cada objeto (para conferir o código do desktop com contas diferentes). */
const CAMINHOS = { GRUPO_PRODUTO: '/categorias', SUBGRUPO_PRODUTO: '/categorias', TABELA_PRECO: '/tabelas_preco', CARACTERISTICA_GRADE: '/variacoes' };
const mesmoNome = (a, b) => texto(a).toLocaleUpperCase('pt-BR') === texto(b).toLocaleUpperCase('pt-BR');

/**
 * Contexto da leitura do registro: empresa da integração e a conferência na Mercos desta empresa (GET do código; o
 * código do desktop só é adotado se existe com o mesmo nome; 404 = não é desta conta).
 */
function contexto(conf, cliente, objeto) {
    return {
        empresa: conf.empresaId,
        conferir: async (codigo, nome) => {
            try {
                const r = await cliente.get(empresaMercos(conf), `${CAMINHOS[objeto]}/${texto(codigo)}`);
                const registro = Array.isArray(r) ? r[0] : r;
                return !!(registro && typeof registro === 'object' && !registro.excluido && mesmoNome(registro.nome, nome));
            } catch (erro) {
                if (naoExiste(erro)) return false;
                throw erro;
            }
        },
    };
}

// ------------------------------------------------------------------------------------------------ dados (banco)

/** Acesso ao banco; os testes passam um objeto com as mesmas funções em opcoes.dados. */
const DADOS = {
    async produto(id) {
        const [l] = await consultar(`SELECT p.CODIGO AS codigo, TRIM(p.DESCRICAO) AS descricao, IFNULL(p.DESTACAR, 'N') AS destacar, IFNULL(p.ATIVO, 'S') AS ativo,
                TRIM(IFNULL(p.NUM_ORIGINAL, '')) AS identificacao, TRIM(IFNULL(m.DESCRICAO, '')) AS marca
            FROM ${B('publico')}.cad_prod p LEFT JOIN ${B('publico')}.cad_pmar m ON m.CODIGO = p.MARCA AND IFNULL(p.MARCA, 0) > 0
            WHERE p.CODIGO = :id`, { id });
        if (!l) return null;
        return { codigo: n(l.codigo), descricao: texto(l.descricao), site: texto(l.destacar).toUpperCase() !== 'N', ativo: texto(l.ativo).toUpperCase() !== 'N', identificacao: texto(l.identificacao), marca: texto(l.marca) };
    },
    /** Unidades do produto (unid_prod), na ordem do desktop (CODIGO). */
    async unidades(produto) {
        const r = await consultar(`SELECT u.CODUNID AS unidade, TRIM(u.SIGLA) AS sigla, IFNULL(u.PADR_SAI, 'N') AS padrao, u.FATOR_QTDE AS fq, u.FATOR_VAL AS fv
            FROM ${B('publico')}.unid_prod u WHERE u.PRODUTO = :produto ORDER BY u.CODIGO`, { produto });
        return r.map((l) => ({ unidade: n(l.unidade), sigla: texto(l.sigla), padrao: texto(l.padrao).toUpperCase() === 'S', fatorQtde: Number(l.fq) || 1, fatorValor: Number(l.fv) || 1 }));
    },
    /** Sigla de cada unidade do cadastro de unidades (cad_unid). */
    async siglasDasUnidades(unidades) {
        const lista = [...new Set(unidades.map(n).filter((x) => x > 0))];
        if (!lista.length) return new Map();
        const r = await consultar(`SELECT CODIGO AS c, TRIM(SIGLA) AS s FROM ${B('publico')}.cad_unid WHERE CODIGO IN (:lista)`, { lista });
        return new Map(r.map((l) => [n(l.c), texto(l.s)]));
    },
    /** Códigos do produto na empresa: [{ id (linha), mercos, unidade }]. */
    async codigos(produto, empresa) {
        const r = await consultar(`SELECT ID AS id, TRIM(MERCOS_ID) AS mercos, IFNULL(UNIDADE_ID, 0) AS unidade FROM ${B('publico')}.produto_mercos_ids
            WHERE PRODUTO_ID = :produto AND EMPRESA_ID = :empresa ORDER BY ID`, { produto, empresa });
        return r.map((l) => ({ id: n(l.id), mercos: texto(l.mercos), unidade: n(l.unidade) }));
    },
    async gravarCodigo({ id = 0, produto, empresa, unidade, mercos }) {
        if (id) {
            await executar(`UPDATE ${B('publico')}.produto_mercos_ids SET MERCOS_ID = :mercos WHERE ID = :id`, { id, mercos: String(mercos) });
            return;
        }
        const [ja] = await consultar(`SELECT ID AS id FROM ${B('publico')}.produto_mercos_ids WHERE PRODUTO_ID = :produto AND EMPRESA_ID = :empresa AND MERCOS_ID = :mercos AND IFNULL(UNIDADE_ID, 0) = :unidade`,
            { produto, empresa, unidade: n(unidade), mercos: String(mercos) });
        if (ja) return;
        await executar(`INSERT INTO ${B('publico')}.produto_mercos_ids (PRODUTO_ID, MERCOS_ID, EMPRESA_ID, UNIDADE_ID) VALUES (:produto, :mercos, :empresa, :unidade)`,
            { produto, empresa, unidade: n(unidade), mercos: String(mercos) });
    },
    /**
     * Códigos antigos a excluir na Mercos (produtos_mercos_exclusao, EXCLUIDO = 'N'). Só o desktop grava essa lista, sem a
     * empresa: a web só a envia quando a base usa uma conta Mercos só (com contas diferentes, não se sabe de qual é o código).
     */
    async exclusoesPendentes(produto, empresa) {
        if (empresa !== undefined && !(await codigosEmpresa().contaUnica(empresa))) return [];
        const r = await consultar(`SELECT DISTINCT PRODUTO_MERCOS_ID AS m FROM ${B('publico')}.produtos_mercos_exclusao WHERE PRODUTO_SAX_ID = :produto AND EXCLUIDO = 'N' AND PRODUTO_MERCOS_ID > 0`, { produto });
        return r.map((l) => n(l.m));
    },
    async marcarExcluido(mercos) {
        await executar(`UPDATE ${B('publico')}.produtos_mercos_exclusao SET EXCLUIDO = 'S' WHERE PRODUTO_MERCOS_ID = :m`, { m: n(mercos) });
    },
    /** Saldo do produto (a mesma conta do envio de estoque: setores da integração). */
    async saldo(conf, produto) {
        const ep = require('./estoque_preco');
        const setores = (await ep.setoresDosProdutos(conf, [produto])).get(produto) || [];
        if (!setores.length) return 0;
        return ep.saldoDoProduto(conf, produto, setores);
    },
    /** Preço do produto na tabela padrão da integração (serviço de preços); null sem tabela padrão. */
    async preco(conf, produto) {
        const [t] = await consultar(`SELECT TABELA_PRECO_ID AS t FROM ${B('principal')}.mercos_tabela_preco WHERE INTEGRACAO_MERCOS_ID = :id AND PADRAO = 'S' ORDER BY ID LIMIT 1`, { id: conf.id });
        if (!t) return 0;
        const precos = require('../../precos');
        const ctx = (await precos.tabelas.contexto([produto])).get(produto);
        if (!ctx) return 0;
        const linha = (ctx.linhas || []).find((l) => n(l.TABELA) === n(t.t));
        if (!linha) return 0;
        return r2(precos.calculo.aplicarIndice(linha.PRECO, ctx.indice, !!(ctx.produto && ctx.produto.indexado), 'aplicar'));
    },
    /** Pendência do objeto na fila da Mercos da empresa? */
    async naFila(empresa, objeto, id) {
        const [l] = await consultar(`SELECT ID FROM ${B('principal')}.pendencias_integracao WHERE API = 'MERCOS' AND EMPRESA_ID = :empresa AND OBJETO = :objeto AND ID_OBJETO = :id LIMIT 1`,
            { empresa, objeto, id });
        return !!l;
    },
    /*
     * Grupo, subgrupo, tabela e característica: `mercos` é o código da EMPRESA (codigos.js: a linha da empresa ou o código
     * do desktop adotado). ctx = { empresa, conferir(codigo, nome) } — conferir só é usado com contas Mercos diferentes.
     */
    async grupo(codigo, ctx = {}) {
        const [l] = await consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, IFNULL(NO_SITE, 'N') AS site FROM ${B('publico')}.cad_pgru WHERE CODIGO = :codigo`, { codigo });
        if (!l) return null;
        const nome = texto(l.nome);
        return { codigo: n(l.codigo), nome, site: texto(l.site).toUpperCase() === 'S', mercos: n(await codigoDaEmpresa(ctx, 'GRUPO_PRODUTO', l.codigo, nome)) };
    },
    async subgrupo(id, ctx = {}) {
        const [l] = await consultar(`SELECT s.ID AS id, TRIM(s.DESCRICAO) AS nome, IFNULL(s.NO_SITE, 'N') AS site, s.COD_GRUPO AS grupo
            FROM ${B('publico')}.subgrupos s WHERE s.ID = :id`, { id });
        if (!l) return null;
        const nome = texto(l.nome);
        return { id: n(l.id), nome, site: texto(l.site).toUpperCase() === 'S', mercos: n(await codigoDaEmpresa(ctx, 'SUBGRUPO_PRODUTO', l.id, nome)), grupo: n(l.grupo) };
    },
    async tabela(codigo, ctx = {}) {
        const [l] = await consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS nome, IFNULL(SITE, 'N') AS site FROM ${B('publico')}.tab_precos WHERE CODIGO = :codigo`, { codigo });
        if (!l) return null;
        const nome = texto(l.nome);
        return { codigo: n(l.codigo), nome, site: texto(l.site).toUpperCase() === 'S', mercos: n(await codigoDaEmpresa(ctx, 'TABELA_PRECO', l.codigo, nome)) };
    },
    /** Grava o código devolvido pela Mercos na empresa (e na coluna do desktop quando a base usa uma conta só). */
    async gravarMercosId(objeto, chave, mercos, empresa) {
        await codigosEmpresa().gravar(empresa, objeto, chave, mercos);
    },
    async caracteristica(codigo, ctx = {}) {
        const [l] = await consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS nome, IFNULL(SITE, 'N') AS site, TRIM(IFNULL(MERCOS_ID, '')) AS desktop, IFNULL(ORDEM, 0) AS ordem,
                IFNULL(CARACTERISTICA_PLUG4MARKET, '') AS tipo FROM ${B('publico')}.carac_grade WHERE CODIGO = :codigo`, { codigo });
        if (!l) return null;
        const nome = texto(l.nome);
        const mercos = texto(await codigoDaEmpresa(ctx, 'CARACTERISTICA_GRADE', l.codigo, nome));
        // Os itens seguem a variação: código do desktop só quando a variação desta empresa é a mesma do desktop
        const mesmaDoDesktop = !!mercos && mercos === texto(l.desktop);
        const itens = await consultar(`SELECT i.CODIGO AS codigo, TRIM(i.VALOR) AS valor, TRIM(IFNULL(i.VALOR_REDUZIDO, '')) AS reduzido
            FROM ${B('publico')}.itens_carac i WHERE i.CARAC = :codigo ORDER BY i.ITEM`, { codigo });
        const lista = [];
        for (const i of itens) {
            let m = '';
            if (ctx.empresa !== undefined) {
                const c = codigosEmpresa();
                m = await c.daEmpresa(ctx.empresa, 'ITEM_CARACTERISTICA_GRADE', i.codigo);
                if (!m && mesmaDoDesktop) {
                    m = await c.doDesktop('ITEM_CARACTERISTICA_GRADE', i.codigo);
                    if (m) await c.gravar(ctx.empresa, 'ITEM_CARACTERISTICA_GRADE', i.codigo, m);
                }
            }
            lista.push({ codigo: n(i.codigo), valor: texto(i.valor), reduzido: texto(i.reduzido), mercos: texto(m) });
        }
        return { codigo: n(l.codigo), nome, site: texto(l.site).toUpperCase() === 'S', mercos, ordem: n(l.ordem), cor: texto(l.tipo).toUpperCase() === 'COR', itens: lista };
    },
    /** Grava o código da Mercos do item da característica na empresa (achado pelo código já gravado ou pelo nome). Devolve true se achou o item. */
    async gravarItemCaracteristica(caracteristica, mercos, nome, empresa) {
        let [item] = await consultar(`SELECT i.CODIGO AS c FROM ${B('publico')}.mercos_codigo_empresa m JOIN ${B('publico')}.itens_carac i ON i.CODIGO = m.REGISTRO_ID
            WHERE m.EMPRESA_ID = :empresa AND m.OBJETO = 'ITEM_CARACTERISTICA_GRADE' AND m.MERCOS_ID = :mercos AND i.CARAC = :caracteristica LIMIT 1`,
        { mercos: String(mercos), caracteristica, empresa: n(empresa) });
        if (!item) [item] = await consultar(`SELECT CODIGO AS c FROM ${B('publico')}.itens_carac WHERE CARAC = :caracteristica AND UPPER(TRIM(VALOR)) = :nome LIMIT 1`, { caracteristica, nome: texto(nome).toUpperCase() });
        if (!item) return false;
        await codigosEmpresa().gravar(empresa, 'ITEM_CARACTERISTICA_GRADE', item.c, String(mercos));
        return true;
    },
    /** Unidade do produto pela sigla (códigos pelo SKU): CODUNID ou 0. */
    async unidadePelaSigla(produto, sigla) {
        const [l] = await consultar(`SELECT u.CODUNID AS u FROM ${B('publico')}.unid_prod u JOIN ${B('publico')}.cad_prod p ON p.CODIGO = u.PRODUTO
            WHERE u.PRODUTO = :produto AND u.SIGLA = :sigla LIMIT 1`, { produto, sigla });
        return l ? n(l.u) || -1 : 0;
    },
    async codigoJaExiste(empresa, mercos, unidade) {
        const [l] = await consultar(`SELECT ID FROM ${B('publico')}.produto_mercos_ids WHERE EMPRESA_ID = :empresa AND MERCOS_ID = :mercos AND IFNULL(UNIDADE_ID, 0) = :unidade LIMIT 1`,
            { empresa, mercos: String(mercos), unidade: n(unidade) });
        return !!l;
    },
};

const dadosDe = (opcoes) => ({ ...DADOS, ...(opcoes && opcoes.dados) });

/** Códigos da Mercos de um produto em todas as empresas: [{ empresa, mercos }] (para a exclusão pela web). */
async function codigosDoProduto(produto) {
    const r = await consultar(`SELECT EMPRESA_ID AS e, TRIM(MERCOS_ID) AS m FROM ${B('publico')}.produto_mercos_ids
        WHERE PRODUTO_ID = :produto AND TRIM(IFNULL(MERCOS_ID, '')) NOT IN ('', '0') ORDER BY ID`, { produto: n(produto) });
    const vistos = new Set();
    return r.map((l) => ({ empresa: n(l.e), mercos: texto(l.m) })).filter((c) => {
        const k = `${c.empresa}:${c.mercos}`;
        if (vistos.has(k)) return false;
        vistos.add(k);
        return true;
    });
}

// ------------------------------------------------------------------------------------------------ produto

/** Nome do produto como o desktop (descrição 100, marca e identificação 1 pelos parâmetros). */
function nomeDoProduto(conf, produto) {
    let nome = texto(produto.descricao).slice(0, LIMITE_NOME);
    if (sim(conf, 'concatenar_marca') && produto.marca) nome = `${nome}/${produto.marca}`.slice(0, LIMITE_NOME);
    if (sim(conf, 'concatenar_identificacao')) nome = `${nome} - ${texto(produto.identificacao)}`;
    return nome;
}

/** Corpo do produto (puro). unidade: { sigla, padrao, fatorQtde, fatorValor }. */
function corpoProduto(conf, produto, unidade, saldo, preco) {
    const padrao = !unidade || unidade.padrao;
    return {
        nome: nomeDoProduto(conf, produto),
        codigo: `${produto.codigo}-${unidade ? unidade.sigla : ''}`,
        saldo_estoque: Math.trunc(padrao ? saldo : saldo * unidade.fatorQtde),
        preco_tabela: r2(padrao ? preco : preco * unidade.fatorValor),
    };
}

/** Por que o desktop não enviaria o produto (texto) ou null. */
function motivoSemEnvio(conf, produto) {
    if (!produto) return 'produto excluído do MaestriaTech: nada a enviar';
    if (!sim(conf, 'somente_site')) return '"Somente sincronizar itens com o campo Site" está desmarcado: a integração não envia os produtos';
    if (String(conf.valores && conf.valores.integrar_produtos).toUpperCase() === 'N') return '"Enviar os produtos" está desmarcado na integração: nada a enviar';
    if (!produto.ativo) return 'produto inativo: nada a enviar';
    if (!produto.site) return 'produto sem a marca "Site": nada a enviar';
    return null;
}

/** Exclui um código do produto na Mercos (GET para o nome e o preço; PUT excluido). Devolve o resultado. */
async function excluirProdutoMercos(conf, cliente, mercos, dados) {
    let atual;
    try {
        atual = await cliente.get(empresaMercos(conf), `/produtos/${n(mercos)}`);
    } catch (erro) {
        if (naoExiste(erro)) {
            await dados.marcarExcluido(mercos);
            return nada(`o produto ${mercos} já não existe na Mercos`);
        }
        throw erro;
    }
    if (!atual || typeof atual !== 'object') return nada(`o produto ${mercos} já não existe na Mercos`);
    await cliente.enviar(empresaMercos(conf), 'PUT', `/produtos/${n(mercos)}`, { nome: texto(atual.nome), preco_tabela: Number(atual.preco_tabela) || 0, excluido: true });
    await dados.marcarExcluido(mercos);
    return { ok: true, mensagem: `produto ${mercos} excluído na Mercos` };
}

/** Unidades a enviar: as dos códigos da empresa ou, sem código, a primeira (padrão de saída ou a primeira do produto). */
async function alvosDoProduto(conf, produto, dados) {
    const unidades = await dados.unidades(produto.codigo);
    const padraoSaida = unidades.find((u) => u.padrao) || null;
    const codigos = await dados.codigos(produto.codigo, conf.empresaId);
    if (!codigos.length) {
        const todas = String(conf.valores && conf.valores.unidade_produto).toUpperCase() === 'TODAS_UNIDADES';
        const unidade = todas ? unidades[0] : padraoSaida;
        if (!unidade) return { erro: 'o produto não tem unidade de medida padrão de saída' };
        return { alvos: [{ id: 0, mercos: '', unidadeId: unidade.unidade, unidade }] };
    }
    const siglas = await dados.siglasDasUnidades(codigos.map((c) => c.unidade));
    const alvos = codigos.map((c) => {
        const sigla = siglas.get(c.unidade);
        const unidade = (c.unidade > 0 && sigla ? unidades.find((u) => u.sigla.toUpperCase() === sigla.toUpperCase()) : null) || padraoSaida || unidades[0] || null;
        return { id: c.id, mercos: c.mercos, unidadeId: c.unidade, unidade };
    });
    return { alvos };
}

/** PRODUTO: envia o cadastro (ou exclui o código em VALOR). */
async function processarProduto(conf, cliente, id, p = {}, opcoes = {}) {
    const dados = dadosDe(opcoes);
    if (n(p.valor) > 0) return excluirProdutoMercos(conf, cliente, n(p.valor), dados);
    const produto = await dados.produto(n(id));
    const motivo = motivoSemEnvio(conf, produto);
    if (motivo) return nada(motivo);
    const emDia = opcoes.pedidosEmDia !== undefined ? opcoes.pedidosEmDia : require('./fila').pedidosEmDia(conf, opcoes.agora);
    if (!emDia) return aguardar('Aguardando a leitura dos pedidos da Mercos (o cadastro leva o saldo, que só vai com os pedidos dela lidos há pouco)');
    const { alvos, erro } = await alvosDoProduto(conf, produto, dados);
    if (erro) return definitivo(`Não enviado: ${erro}`);
    const saldo = await dados.saldo(conf, produto.codigo);
    const preco = await dados.preco(conf, produto.codigo);
    const enviados = [];
    const erros = [];
    for (const a of alvos) {
        const corpo = corpoProduto(conf, produto, a.unidade, saldo, preco);
        try {
            if (!texto(a.mercos) || texto(a.mercos) === '0') {
                const r = await cliente.enviar(empresaMercos(conf), 'POST', '/produtos', corpo);
                const novo = n(r && r.id) || n(r && r.json && r.json.id);
                if (!novo) { erros.push(`${corpo.codigo}: a Mercos não devolveu o código do produto criado`); continue; }
                await dados.gravarCodigo({ id: a.id, produto: produto.codigo, empresa: conf.empresaId, unidade: a.unidadeId, mercos: novo });
                enviados.push(`${corpo.codigo} criado (código ${novo})`);
            } else {
                await cliente.enviar(empresaMercos(conf), 'PUT', `/produtos/${texto(a.mercos)}`, corpo);
                enviados.push(`${corpo.codigo} (código ${texto(a.mercos)})`);
            }
        } catch (e) {
            erros.push(`${corpo.codigo}: ${e.message}`);
        }
    }
    // Códigos antigos do produto (unidade retirada no cadastro): o desktop os exclui depois de cada envio, sem parar no erro
    for (const m of await dados.exclusoesPendentes(produto.codigo, conf.empresaId).catch(() => [])) {
        try { await excluirProdutoMercos(conf, cliente, m, dados); } catch (e) { /* como o desktop: fica para o próximo envio */ }
    }
    if (erros.length) return { ok: false, mensagem: `Não enviado: ${erros.join('; ')}${enviados.length ? ` (enviados: ${enviados.join(', ')})` : ''}` };
    return { ok: true, mensagem: `produto enviado: ${enviados.join(', ')}` };
}

// ------------------------------------------------------------------------------------------------ categorias e tabelas

/** Exclusão genérica: GET do registro na Mercos para o nome; PUT com excluido. */
async function excluirNaMercos(conf, cliente, caminho, mercos, extra = {}, rotulo = 'registro') {
    let atual;
    try {
        atual = await cliente.get(empresaMercos(conf), `${caminho}/${n(mercos)}`);
    } catch (erro) {
        if (naoExiste(erro)) return nada(`${rotulo} ${mercos} já não existe na Mercos`);
        throw erro;
    }
    await cliente.enviar(empresaMercos(conf), 'PUT', `${caminho}/${n(mercos)}`, { nome: texto(atual && atual.nome), ...extra, excluido: true });
    return { ok: true, mensagem: `${rotulo} ${mercos} excluído na Mercos` };
}

/** POST (grava o código devolvido) ou PUT do registro com código. */
async function criarOuAlterar(conf, cliente, { caminho, mercos, corpo, objeto, chave, rotulo }, dados) {
    if (n(mercos) > 0) {
        await cliente.enviar(empresaMercos(conf), 'PUT', `${caminho}/${n(mercos)}`, corpo);
        return { ok: true, mensagem: `${rotulo} enviado (código ${n(mercos)} da Mercos)` };
    }
    const r = await cliente.enviar(empresaMercos(conf), 'POST', caminho, corpo);
    const novo = n(r && r.id) || n(r && r.json && r.json.id);
    if (!novo) return { ok: false, mensagem: `Não enviado: a Mercos não devolveu o código do ${rotulo} criado` };
    await dados.gravarMercosId(objeto, chave, novo, conf.empresaId);
    return { ok: true, mensagem: `${rotulo} criado na Mercos (código ${novo})` };
}

async function processarGrupo(conf, cliente, id, p = {}, opcoes = {}) {
    const dados = dadosDe(opcoes);
    if (n(p.valor) > 0) return excluirNaMercos(conf, cliente, '/categorias', n(p.valor), {}, 'grupo');
    const g = await dados.grupo(n(id), contexto(conf, cliente, 'GRUPO_PRODUTO'));
    if (!g) return nada('grupo excluído do MaestriaTech: nada a enviar');
    if (!g.site) return nada('grupo sem a marca "Site": nada a enviar');
    return criarOuAlterar(conf, cliente, { caminho: '/categorias', mercos: g.mercos, corpo: { nome: g.nome }, objeto: 'GRUPO_PRODUTO', chave: g.codigo, rotulo: 'grupo' }, dados);
}

async function processarSubgrupo(conf, cliente, id, p = {}, opcoes = {}) {
    const dados = dadosDe(opcoes);
    if (n(p.valor) > 0) return excluirNaMercos(conf, cliente, '/categorias', n(p.valor), {}, 'subgrupo');
    const s = await dados.subgrupo(n(id), contexto(conf, cliente, 'SUBGRUPO_PRODUTO'));
    if (!s) return nada('subgrupo excluído do MaestriaTech: nada a enviar');
    if (!s.site) return nada('subgrupo sem a marca "Site": nada a enviar');
    const g = await dados.grupo(s.grupo, contexto(conf, cliente, 'GRUPO_PRODUTO'));
    if (!g || !g.mercos) {
        if (g && await dados.naFila(conf.empresaId, 'GRUPO_PRODUTO', g.codigo)) return aguardar('Aguardando o envio do grupo à Mercos (o subgrupo vai dentro dele)');
        return definitivo(`Não enviado: o grupo ${g ? `"${g.nome}"` : s.grupo} ainda não está na Mercos (marque "Site" no grupo e grave-o para enviá-lo)`);
    }
    return criarOuAlterar(conf, cliente, {
        caminho: '/categorias', mercos: s.mercos, corpo: { nome: s.nome, categoria_pai_id: String(g.mercos) }, objeto: 'SUBGRUPO_PRODUTO', chave: s.id, rotulo: 'subgrupo',
    }, dados);
}

async function processarTabela(conf, cliente, id, p = {}, opcoes = {}) {
    const dados = dadosDe(opcoes);
    if (n(p.valor) > 0) return excluirNaMercos(conf, cliente, '/tabelas_preco', n(p.valor), { tipo: 'P' }, 'tabela de preço');
    const t = await dados.tabela(n(id), contexto(conf, cliente, 'TABELA_PRECO'));
    if (!t) return nada('tabela de preço excluída do MaestriaTech: nada a enviar');
    if (!t.site) return nada('tabela de preço sem a marca "Site": nada a enviar');
    return criarOuAlterar(conf, cliente, { caminho: '/tabelas_preco', mercos: t.mercos, corpo: { nome: t.nome, tipo: 'P' }, objeto: 'TABELA_PRECO', chave: t.codigo, rotulo: 'tabela de preço' }, dados);
}

// ------------------------------------------------------------------------------------------------ características de grade

/** Corpos da variação (puros). */
function corpoVariacao(c, { alteracao = false } = {}) {
    if (!alteracao) return { nome: c.nome, ordem: c.ordem, itens_variacao: c.itens.map((i) => ({ nome: i.valor })) };
    return {
        id: n(c.mercos), nome: c.nome, ordem: c.ordem,
        itens_variacao: c.itens.map((i) => ({ ...(n(i.mercos) > 0 ? { id: n(i.mercos) } : {}), nome: i.valor, ...(c.cor ? { cor: i.reduzido } : {}) })),
    };
}

async function processarCaracteristica(conf, cliente, id, p = {}, opcoes = {}) {
    const dados = dadosDe(opcoes);
    const c = await dados.caracteristica(n(id), contexto(conf, cliente, 'CARACTERISTICA_GRADE'));
    if (!c) return nada('característica de grade excluída do MaestriaTech: nada a enviar');
    if (!c.site) return nada('característica de grade sem a marca "Site": nada a enviar');
    let mercos = texto(c.mercos);
    if (!n(mercos)) {
        const r = await cliente.enviar(empresaMercos(conf), 'POST', '/variacoes', corpoVariacao(c));
        mercos = String(n(r && r.json && r.json.id) || n(r && r.id) || '');
        if (!n(mercos)) return { ok: false, mensagem: 'Não enviado: a Mercos não devolveu o código da variação criada' };
        await dados.gravarMercosId('CARACTERISTICA_GRADE', c.codigo, mercos, conf.empresaId);
    } else {
        await cliente.enviar(empresaMercos(conf), 'PUT', `/variacoes/${mercos}`, corpoVariacao(c, { alteracao: true }));
    }
    // Códigos dos itens: lidos de volta da Mercos (o desktop esperava 5 s antes)
    let itens = 0;
    try {
        if (config.esperaVariacaoMs > 0) await config.esperar(config.esperaVariacaoMs);
        const lida = await cliente.get(empresaMercos(conf), `/variacoes/${mercos}`);
        for (const v of (Array.isArray(lida) ? lida : [lida]).filter((x) => x && typeof x === 'object')) {
            for (const i of Array.isArray(v.itens_variacao) ? v.itens_variacao : []) {
                if (n(i.id) && await dados.gravarItemCaracteristica(c.codigo, n(i.id), i.nome, conf.empresaId)) itens += 1;
            }
        }
    } catch (erro) {
        return { ok: true, mensagem: `variação enviada (código ${mercos} da Mercos), mas os códigos dos itens não foram lidos: ${erro.message}` };
    }
    return { ok: true, mensagem: `variação enviada (código ${mercos} da Mercos, ${itens} item(ns) ligado(s))` };
}

// ------------------------------------------------------------------------------------------------ códigos pelo SKU

/**
 * Busca os códigos dos produtos na Mercos pelo SKU ("<produto>-<sigla>", o código que o SAX manda) e grava os que
 * faltam em produto_mercos_ids da empresa (TFrmParametroMercos.sbIntegrarIDprodutosClick). Produto inativo ou excluído
 * na Mercos não entra. opcoes: { alteradoApos (padrão 2020-01-01 00:00:00, como o desktop), dados }.
 * Devolve { lidos, vinculados, ja_existiam, sem_produto, incompleta, itens_sem_produto }.
 */
async function buscarCodigosPorSku(conf, cliente, opcoes = {}) {
    const dados = dadosDe(opcoes);
    const { registros, incompleta } = await cliente.listar(empresaMercos(conf), '/produtos', { alteradoApos: opcoes.alteradoApos || '2020-01-01 00:00:00' });
    const r = { lidos: registros.length, vinculados: 0, ja_existiam: 0, sem_produto: 0, ignorados: 0, incompleta: !!incompleta, itens_sem_produto: [] };
    for (const o of registros) {
        if (o.ativo === false || o.excluido === true || o.excluido === undefined) { r.ignorados += 1; continue; }
        const mercos = n(o.id);
        const sku = texto(o.codigo);
        const traco = sku.indexOf('-');
        const produto = traco > 0 ? n(sku.slice(0, traco)) : 0;
        const sigla = traco >= 0 ? sku.slice(traco + 1) : sku;
        if (!mercos || !produto) { r.sem_produto += 1; if (r.itens_sem_produto.length < 50) r.itens_sem_produto.push(sku || String(mercos)); continue; }
        const unidade = await dados.unidadePelaSigla(produto, sigla);
        if (!unidade) { r.sem_produto += 1; if (r.itens_sem_produto.length < 50) r.itens_sem_produto.push(sku); continue; }
        const unid = unidade > 0 ? unidade : 0;
        if (await dados.codigoJaExiste(conf.empresaId, mercos, unid)) { r.ja_existiam += 1; continue; }
        await dados.gravarCodigo({ produto, empresa: conf.empresaId, unidade: unid, mercos });
        r.vinculados += 1;
    }
    return r;
}

const PROCESSADORES = {
    PRODUTO: processarProduto,
    CARACTERISTICA_GRADE: processarCaracteristica,
    GRUPO_PRODUTO: processarGrupo,
    SUBGRUPO_PRODUTO: processarSubgrupo,
    TABELA_PRECO: processarTabela,
};

module.exports = {
    PROCESSADORES, PRIORIDADES, DADOS, config, codigosDoProduto, nomeDoProduto, corpoProduto, motivoSemEnvio, corpoVariacao,
    processarProduto, processarGrupo, processarSubgrupo, processarTabela, processarCaracteristica, excluirProdutoMercos, buscarCodigosPorSku,
};
