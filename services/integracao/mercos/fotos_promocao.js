const crypto = require('crypto');
const { QueryTypes } = require('sequelize');

/*
 * Integração Mercos — fotos dos produtos e preço promocional pela fila (etapa 5; docs/integracao_mercos/decisoes.md,
 * "Etapa 5"). Corpos e regras do desktop (uIntegracaoMercos.pas: integrarFotoProduto, integrarPrecoPromocional;
 * filtros de InserePendenciaIntegracaoMercos, uFuncoesIntegracoes.pas). O envio olha o ESTADO ATUAL do registro.
 *
 * FOTO_PRODUTO (ID_OBJETO = produto): POST /imagens_produto { produto_id, imagem_base64, ordem } para cada código da
 *   Mercos do produto na empresa (um por unidade), como o desktop. Decisão 1 da etapa 5: só as fotos novas ou com o
 *   conteúdo alterado (SHA-1 guardado em principal.mercos_foto por empresa, código da Mercos e foto) — o desktop
 *   reenviava todas a cada alteração e elas se repetiam na Mercos. A foto apagada no SAX não é apagada na Mercos (a
 *   exclusão da imagem não está documentada para o SAX), e só a mudança de ordem não reenvia nada. Fotos lidas como o
 *   cadastro as grava (controllers/compra/produto_fotos.js: imagem no banco ou arquivo na pasta das fotos). Mesmas
 *   regras do produto ("Somente itens com Site", "Enviar os produtos", ativo e "Site"). Produto ainda sem código na
 *   empresa: aguarda se o cadastro está na fila, senão erro claro.
 *
 * PRECO_PROMOCIONAL (ID_OBJETO = produto, tabela_preco_id = tabela): como o desktop, uma promoção da Mercos por código
 *   do produto: { nome: "promocao-<produto>-<fim>", data_inicial, data_final, regras: [{ produto_id, desconto }] }, com
 *   o desconto em % do preço da tabela (preço e promoção × FATOR_VAL fora da unidade padrão). Promoção marcada
 *   (prod_tabprecos.PROMOCIONAL_MARCADO): de hoje até a validade (VALID_PROM; sem ela, 30 dias). Desmarcada, com
 *   promoção já criada: encerrada (início e fim ontem), e o controle é apagado (a próxima marcação cria outra).
 *   POST /promocoes (id e regras[0].regra_id da resposta) ou PUT /promocoes/{id}. Decisão 2 da etapa 5: o controle
 *   (publico.promocao_produto_mercos) passa a ser por empresa e por código da Mercos (EMPRESA_ID e PRODUTO_MERCOS_ID);
 *   a linha gravada pelo desktop (as duas nulas) é adotada na primeira vez. O desktop nunca punha a promoção na fila:
 *   a web a põe ao enviar o preço do produto (fila.js), para cada tabela "Site" com promoção marcada ou já criada.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}) => db().query(sql, { type: QueryTypes.SELECT, replacements });
const executar = (sql, replacements = {}) => db().query(sql, { replacements });
const texto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? '')).trim();
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const sim = (conf, campo) => String(conf.valores && conf.valores[campo]).toUpperCase() === 'S';

const TIPOS_ACEITOS = ['image/jpeg', 'image/png', 'image/gif'];
const DIAS_PROMOCAO = 30;

const nada = (mensagem) => ({ ok: true, nada: true, mensagem });
const aguardar = (mensagem) => ({ ok: false, aguardar: true, mensagem });
const definitivo = (mensagem) => ({ ok: false, definitivo: true, mensagem });
const empresaMercos = (conf) => require('./configuracao').paraCliente(conf);
const naoExiste = (erro) => erro && Number(erro.statusMercos || erro.status) === 404;
const hashDe = (buffer) => crypto.createHash('sha1').update(buffer).digest('hex');

// ------------------------------------------------------------------------------------------------ dados (banco)

/** Acesso ao banco; os testes passam um objeto com as mesmas funções em opcoes.dados. */
const DADOS = {
    produto: (id) => require('./cadastros_produto').DADOS.produto(id),
    unidades: (produto) => require('./cadastros_produto').DADOS.unidades(produto),
    siglasDasUnidades: (lista) => require('./cadastros_produto').DADOS.siglasDasUnidades(lista),
    codigos: (produto, empresa) => require('./cadastros_produto').DADOS.codigos(produto, empresa),
    naFila: (empresa, objeto, id) => require('./cadastros_produto').DADOS.naFila(empresa, objeto, id),
    async fotos(produto) {
        const r = await consultar(`SELECT CODIGO AS codigo, SEQ AS seq, FOTO AS foto FROM ${B('publico')}.fotos_prod WHERE PRODUTO = :produto ORDER BY SEQ, CODIGO`, { produto: n(produto) });
        return r.map((l) => ({ codigo: n(l.codigo), seq: n(l.seq), foto: l.foto }));
    },
    /** Conteúdo da foto como o cadastro grava: { buffer, mime } ou null (arquivo não encontrado / vazia). */
    async conteudo(foto) {
        const fotosSax = require('../../../controllers/compra/produto_fotos');
        const c = fotosSax.conteudoFoto(foto.foto);
        if (c.tipo === 'imagem') return { buffer: c.buffer, mime: c.mime };
        if (c.tipo === 'arquivo') {
            const lido = await fotosSax.lerArquivo(c.nome);
            return lido ? { buffer: lido.buffer, mime: lido.mime, nome: c.nome } : { ausente: c.nome };
        }
        return null;
    },
    async fotosEnviadas(empresa, mercos) {
        const r = await consultar(`SELECT FOTO_ID AS foto, HASH AS hash FROM ${B('principal')}.mercos_foto WHERE EMPRESA_ID = :empresa AND PRODUTO_MERCOS_ID = :mercos`,
            { empresa: n(empresa), mercos: String(mercos) });
        return new Map(r.map((l) => [n(l.foto), texto(l.hash)]));
    },
    async gravarFotoEnviada({ empresa, mercos, foto, hash, ordem, imagem }) {
        await executar(`INSERT INTO ${B('principal')}.mercos_foto (EMPRESA_ID, PRODUTO_MERCOS_ID, FOTO_ID, HASH, ORDEM, MERCOS_IMAGEM_ID, DATA_ENVIO)
            VALUES (:empresa, :mercos, :foto, :hash, :ordem, :imagem, NOW())
            ON DUPLICATE KEY UPDATE HASH = VALUES(HASH), ORDEM = VALUES(ORDEM), MERCOS_IMAGEM_ID = IFNULL(VALUES(MERCOS_IMAGEM_ID), MERCOS_IMAGEM_ID), DATA_ENVIO = NOW()`,
        { empresa: n(empresa), mercos: String(mercos), foto: n(foto), hash, ordem: n(ordem), imagem: n(imagem) || null });
    },
    /** Linha do produto na tabela de preço: { preco, promocao, validade (AAAA-MM-DD ou ''), marcada } ou null. */
    async precoNaTabela(produto, tabela) {
        const [l] = await consultar(`SELECT PRECO AS preco, PROMOCAO AS promocao, IF(VALID_PROM > '1900-01-01', DATE_FORMAT(VALID_PROM, '%Y-%m-%d'), '') AS validade,
                IFNULL(PROMOCIONAL_MARCADO, 'N') AS marcada FROM ${B('publico')}.prod_tabprecos WHERE PRODUTO = :produto AND TABELA = :tabela LIMIT 1`,
        { produto: n(produto), tabela: n(tabela) });
        if (!l) return null;
        return { preco: Number(l.preco) || 0, promocao: Number(l.promocao) || 0, validade: texto(l.validade), marcada: texto(l.marcada).toUpperCase() === 'S' };
    },
    async tabela(codigo) {
        const [l] = await consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS nome, IFNULL(SITE, 'N') AS site FROM ${B('publico')}.tab_precos WHERE CODIGO = :codigo`, { codigo: n(codigo) });
        return l ? { codigo: n(l.codigo), nome: texto(l.nome), site: texto(l.site).toUpperCase() === 'S' } : null;
    },
    /** Controle da promoção na Mercos (da empresa e do código; sem ele, a linha do desktop do produto e da tabela). */
    async promocao(produto, tabela, empresa, mercos) {
        const [l] = await consultar(`SELECT ID AS id, PROMOCAO_MERCOS_ID AS promocao, EMPRESA_ID AS empresa FROM ${B('publico')}.promocao_produto_mercos
            WHERE PRODUTO_ID = :produto AND TABELA_PRECO_ID = :tabela
              AND ((EMPRESA_ID = :empresa AND PRODUTO_MERCOS_ID = :mercos) OR (EMPRESA_ID IS NULL AND PRODUTO_MERCOS_ID IS NULL))
            ORDER BY EMPRESA_ID IS NULL, ID LIMIT 1`, { produto: n(produto), tabela: n(tabela), empresa: n(empresa), mercos: String(mercos) });
        return l && n(l.promocao) > 0 ? { id: n(l.id), promocao: n(l.promocao), doDesktop: l.empresa === null } : null;
    },
    async gravarPromocao({ id = 0, produto, tabela, empresa, mercos, promocao, regra }) {
        if (id) {
            await executar(`UPDATE ${B('publico')}.promocao_produto_mercos SET PROMOCAO_MERCOS_ID = :promocao, REGRA_PROMOCAO_MERCOS_ID = IFNULL(:regra, REGRA_PROMOCAO_MERCOS_ID),
                EMPRESA_ID = :empresa, PRODUTO_MERCOS_ID = :mercos WHERE ID = :id`, { id, promocao: n(promocao), regra: n(regra) || null, empresa: n(empresa), mercos: String(mercos) });
            return;
        }
        await executar(`INSERT INTO ${B('publico')}.promocao_produto_mercos (PROMOCAO_MERCOS_ID, REGRA_PROMOCAO_MERCOS_ID, PRODUTO_ID, TABELA_PRECO_ID, EMPRESA_ID, PRODUTO_MERCOS_ID)
            VALUES (:promocao, :regra, :produto, :tabela, :empresa, :mercos)`,
        { promocao: n(promocao), regra: n(regra) || null, produto: n(produto), tabela: n(tabela), empresa: n(empresa), mercos: String(mercos) });
    },
    async apagarPromocao(id) {
        await executar(`DELETE FROM ${B('publico')}.promocao_produto_mercos WHERE ID = :id`, { id: n(id) });
    },
    hoje: () => {
        const d = new Date();
        const p = (x) => String(x).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    },
};

const dadosDe = (opcoes) => ({ ...DADOS, ...(opcoes && opcoes.dados) });

/** Códigos da Mercos do produto na empresa, com a unidade: [{ mercos, unidade: { padrao, fatorValor, sigla } }]. */
async function codigosComUnidade(conf, produto, dados) {
    const codigos = (await dados.codigos(produto, conf.empresaId)).filter((c) => !['', '0'].includes(texto(c.mercos)));
    if (!codigos.length) return [];
    const unidades = await dados.unidades(produto);
    const padrao = unidades.find((u) => u.padrao) || null;
    const siglas = await dados.siglasDasUnidades(codigos.map((c) => c.unidade));
    return codigos.map((c) => {
        const sigla = siglas.get(c.unidade);
        const unidade = (c.unidade > 0 && sigla ? unidades.find((u) => u.sigla.toUpperCase() === sigla.toUpperCase()) : null) || padrao || unidades[0] || null;
        return { mercos: texto(c.mercos), unidade };
    });
}

/** Produto sem código na empresa: aguarda o cadastro que está na fila ou erro claro. */
async function semCodigo(conf, produto, dados, oque) {
    if (await dados.naFila(conf.empresaId, 'PRODUTO', produto)) return aguardar(`Aguardando o envio do cadastro do produto (${oque} só vai(ão) com o produto na Mercos)`);
    return definitivo(`Não enviado: o produto ainda não tem código da Mercos nesta empresa (envie o cadastro do produto ou use "Buscar códigos dos produtos" em Cargas iniciais)`);
}

// ------------------------------------------------------------------------------------------------ fotos

/** FOTO_PRODUTO: envia as fotos novas ou alteradas a cada código da Mercos do produto. */
async function processarFotos(conf, cliente, id, p = {}, opcoes = {}) {
    const dados = dadosDe(opcoes);
    const produto = await dados.produto(n(id));
    const motivo = require('./cadastros_produto').motivoSemEnvio(conf, produto);
    if (motivo) return nada(motivo.replace('nada a enviar', 'as fotos não vão'));
    const codigos = await codigosComUnidade(conf, produto.codigo, dados);
    if (!codigos.length) return semCodigo(conf, produto.codigo, dados, 'as fotos');
    const fotos = await dados.fotos(produto.codigo);
    if (!fotos.length) return nada('o produto não tem fotos: nada a enviar');
    // Lê todas antes de enviar: uma foto ilegível não deixa o envio pela metade
    const lidas = [];
    for (const f of fotos) {
        const c = await dados.conteudo(f);
        if (!c) return definitivo(`Não enviado: a foto ${f.seq} está vazia no cadastro do produto`);
        if (c.ausente) return { ok: false, mensagem: `Não enviado: a foto ${f.seq} (${c.ausente}) não foi encontrada na pasta de fotos, ou o servidor do MaestriaTech não tem acesso à pasta (Parâmetros do sistema > Pasta das fotos)` };
        if (!TIPOS_ACEITOS.includes(c.mime)) return definitivo(`Não enviado: a foto ${f.seq} está em formato que a Mercos não recebe do MaestriaTech (${c.mime}); use JPG, PNG ou GIF`);
        lidas.push({ ...f, buffer: c.buffer, hash: hashDe(c.buffer) });
    }
    let enviadas = 0;
    let iguais = 0;
    const erros = [];
    for (const c of codigos) {
        const ja = await dados.fotosEnviadas(conf.empresaId, c.mercos);
        for (const f of lidas) {
            if (ja.get(f.codigo) === f.hash) { iguais += 1; continue; }
            try {
                const r = await cliente.enviar(empresaMercos(conf), 'POST', '/imagens_produto', { produto_id: n(c.mercos), imagem_base64: f.buffer.toString('base64'), ordem: f.seq });
                await dados.gravarFotoEnviada({ empresa: conf.empresaId, mercos: c.mercos, foto: f.codigo, hash: f.hash, ordem: f.seq, imagem: n(r && r.id) || n(r && r.json && r.json.id) });
                enviadas += 1;
            } catch (e) {
                erros.push(`foto ${f.seq} no código ${c.mercos}: ${e.message}`);
                break; // como o desktop: para no primeiro erro de cada código
            }
        }
    }
    if (erros.length) return { ok: false, mensagem: `Não enviado: ${erros.join('; ')}${enviadas ? ` (${enviadas} foto(s) enviada(s))` : ''}` };
    if (!enviadas) return nada(`as ${iguais} foto(s) já estavam na Mercos: nada a enviar`);
    return { ok: true, mensagem: `${enviadas} foto(s) enviada(s)${iguais ? `, ${iguais} já estavam na Mercos` : ''}` };
}

// ------------------------------------------------------------------------------------------------ promoção

const somarDias = (iso, dias) => {
    const d = new Date(`${iso}T12:00:00`);
    d.setDate(d.getDate() + dias);
    return d.toISOString().slice(0, 10);
};

/** Corpo da promoção (puro), como o desktop. linha: { preco, promocao, validade, marcada }; unidade: { padrao, fatorValor }. */
function corpoPromocao({ produto, mercos, linha, unidade, hoje }) {
    const inicio = linha.marcada ? hoje : somarDias(hoje, -1);
    const fim = linha.marcada ? (linha.validade && linha.validade >= hoje ? linha.validade : somarDias(hoje, DIAS_PROMOCAO)) : somarDias(hoje, -1);
    const fator = !unidade || unidade.padrao ? 1 : Number(unidade.fatorValor) || 1;
    const valor = r2(linha.preco * fator);
    const promocao = r2(linha.promocao * fator);
    const desconto = valor > 0 ? r2(Math.abs((promocao / valor - 1) * 100)) : 0;
    return {
        nome: `promocao-${n(produto)}-${fim}`,
        data_inicial: inicio,
        data_final: fim,
        regras: [{ produto_id: n(mercos), desconto: Number(String(desconto).slice(0, 8)) }],
    };
}

/** PRECO_PROMOCIONAL: cria, altera ou encerra a promoção do produto na tabela, por código da Mercos. */
async function processarPromocao(conf, cliente, id, p = {}, opcoes = {}) {
    const dados = dadosDe(opcoes);
    const tabelaId = n(p.tabela);
    const produto = await dados.produto(n(id));
    if (!produto) return nada('produto excluído do MaestriaTech: nada a enviar');
    if (!sim(conf, 'somente_site')) return nada('"Somente sincronizar itens com o campo Site" está desmarcado: a integração não envia promoções');
    if (!produto.ativo || !produto.site) return nada('produto inativo ou sem a marca "Site": a promoção não vai');
    const tabela = tabelaId ? await dados.tabela(tabelaId) : null;
    if (!tabela) return nada('pendência sem tabela de preço (ou tabela excluída): nada a enviar');
    if (!tabela.site) return nada(`a tabela "${tabela.nome}" não tem a marca "Site": a promoção não vai`);
    const linha = await dados.precoNaTabela(produto.codigo, tabelaId);
    const codigos = await codigosComUnidade(conf, produto.codigo, dados);
    if (!codigos.length) {
        if (!linha || !linha.marcada) return nada('produto sem código da Mercos e sem promoção marcada: nada a enviar');
        return semCodigo(conf, produto.codigo, dados, 'a promoção');
    }
    if (linha && linha.marcada && !(linha.preco > 0)) return definitivo(`Não enviado: o produto não tem preço na tabela "${tabela.nome}" (o desconto da promoção é calculado sobre ele)`);
    const hoje = dados.hoje();
    const feitos = [];
    for (const c of codigos) {
        const controle = await dados.promocao(produto.codigo, tabelaId, conf.empresaId, c.mercos);
        if (!linha || !linha.marcada) {
            if (!controle) continue; // nada criado na Mercos: nada a encerrar
            const corpo = corpoPromocao({ produto: produto.codigo, mercos: c.mercos, linha: linha || { preco: 0, promocao: 0, marcada: false }, unidade: c.unidade, hoje });
            try {
                await cliente.enviar(empresaMercos(conf), 'PUT', `/promocoes/${controle.promocao}`, corpo);
            } catch (e) {
                if (!naoExiste(e)) return { ok: false, mensagem: `Não enviado: ${e.message}${feitos.length ? ` (${feitos.join(', ')})` : ''}` };
            }
            await dados.apagarPromocao(controle.id);
            feitos.push(`promoção do código ${c.mercos} encerrada`);
            continue;
        }
        const corpo = corpoPromocao({ produto: produto.codigo, mercos: c.mercos, linha, unidade: c.unidade, hoje });
        try {
            if (controle) {
                try {
                    await cliente.enviar(empresaMercos(conf), 'PUT', `/promocoes/${controle.promocao}`, corpo);
                    await dados.gravarPromocao({ id: controle.id, produto: produto.codigo, tabela: tabelaId, empresa: conf.empresaId, mercos: c.mercos, promocao: controle.promocao });
                    feitos.push(`promoção do código ${c.mercos} atualizada (${corpo.regras[0].desconto}% até ${corpo.data_final})`);
                    continue;
                } catch (e) {
                    if (!naoExiste(e)) throw e;
                    await dados.apagarPromocao(controle.id); // apagada na Mercos: cria outra
                }
            }
            const r = await cliente.enviar(empresaMercos(conf), 'POST', '/promocoes', corpo);
            const json = (r && r.json) || {};
            const novo = n(json.id) || n(r && r.id);
            if (!novo) return { ok: false, mensagem: 'Não enviado: a Mercos não devolveu o código da promoção criada' };
            const regra = Array.isArray(json.regras) && json.regras[0] ? n(json.regras[0].regra_id) : 0;
            await dados.gravarPromocao({ produto: produto.codigo, tabela: tabelaId, empresa: conf.empresaId, mercos: c.mercos, promocao: novo, regra });
            feitos.push(`promoção do código ${c.mercos} criada (${corpo.regras[0].desconto}% até ${corpo.data_final})`);
        } catch (e) {
            return { ok: false, mensagem: `Não enviado: ${e.message}${feitos.length ? ` (${feitos.join(', ')})` : ''}` };
        }
    }
    if (!feitos.length) return nada('sem promoção marcada nem promoção criada na Mercos: nada a enviar');
    return { ok: true, mensagem: `tabela "${tabela.nome}": ${feitos.join(', ')}` };
}

/**
 * Pendências de promoção dos produtos cujo preço acabou de ser enviado (empresa da web): uma por tabela "Site" com a
 * promoção marcada ou com promoção já criada na Mercos. Devolve quantas linhas entraram ou renovaram.
 */
async function enfileirarPromocoes(empresa, produtos) {
    const lista = [...new Set((produtos || []).map(Number).filter((x) => x > 0))];
    if (!lista.length) return 0;
    try {
        const r = await executar(`INSERT INTO ${B('principal')}.pendencias_integracao (ID_OBJETO, OBJETO, API, DATA_CADASTRO, EMPRESA_ID, PRIORIDADE, VALOR, tabela_preco_id, CONTEUDO_JSON)
            SELECT DISTINCT x.produto, 'PRECO_PROMOCIONAL', 'MERCOS', NOW(), :empresa, 17, '', x.tabela, '' FROM (
                SELECT pt.PRODUTO AS produto, pt.TABELA AS tabela FROM ${B('publico')}.prod_tabprecos pt
                  JOIN ${B('publico')}.tab_precos t ON t.CODIGO = pt.TABELA AND IFNULL(t.SITE, 'N') = 'S'
                 WHERE pt.PRODUTO IN (:lista) AND IFNULL(pt.PROMOCIONAL_MARCADO, 'N') = 'S'
                UNION
                SELECT m.PRODUTO_ID, m.TABELA_PRECO_ID FROM ${B('publico')}.promocao_produto_mercos m
                 WHERE m.PRODUTO_ID IN (:lista) AND (m.EMPRESA_ID = :empresa OR m.EMPRESA_ID IS NULL) AND m.PROMOCAO_MERCOS_ID > 0
            ) x
            ON DUPLICATE KEY UPDATE DATA_CADASTRO = VALUES(DATA_CADASTRO)`, { empresa: n(empresa), lista });
        return Array.isArray(r) ? n(typeof r[1] === 'number' ? r[1] : r[0] && r[0].affectedRows) : 0;
    } catch (erro) {
        const codigo = erro && erro.original ? erro.original.code : '';
        if (!['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(codigo)) console.error('[mercos] pendências de promoção não gravadas:', erro.message);
        return 0;
    }
}

const PROCESSADORES = { FOTO_PRODUTO: processarFotos, PRECO_PROMOCIONAL: processarPromocao };

module.exports = { PROCESSADORES, DADOS, TIPOS_ACEITOS, DIAS_PROMOCAO, processarFotos, processarPromocao, corpoPromocao, enfileirarPromocoes, codigosComUnidade };
