const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/commerceplus/configuracao');
const { chamadaPermitida } = require('../../services/integracao/commerceplus/cliente_http');
const { testarConexao } = require('../../services/integracao/commerceplus/conexao');
const ligacoes = require('../../services/integracao/commerceplus/ligacoes');
const documentos = require('../../utils/documentos');
const cronCommerceplus = require('../../services/integracao/commerceplus/cron');

/*
 * Integração Commerceplus — configuração por empresa. Tabela do desktop ${DB_PREFIX}_principal.integracao_commerceplus
 * (+ colunas da web), lista do desktop integracao_commerceplus_setor_e (setores do estoque) e
 * integracao_commerceplus_pagamento (só da web: CNPJ da instituição de pagamento → tipo de recebimento).
 *
 *   GET  /integracao/commerceplus/empresa/:id              configuração (as senhas nunca voltam: só possui_*) 1014.01 / 315.01
 *   PUT  /integracao/commerceplus/empresa/:id              grava (senha vazia mantém a atual)                1014.03 / 315.03
 *   POST /integracao/commerceplus/testar                   testa com o gravado + o digitado (só consultas)   1014.06 / 315.03
 *   GET  /integracao/commerceplus/empresa/:id/pagamentos   de-para instituição → tipo de recebimento        1014.01 / 315.01
 *   PUT  /integracao/commerceplus/empresa/:id/pagamentos   grava a lista inteira do de-para + tipo padrão    1014.03 / 315.03
 *   GET  /integracao/commerceplus/canais                   canais (intermediador) e tipos de frete           1014.01 / 315.01
 *   PUT  /integracao/commerceplus/canais                   grava as duas listas inteiras                    1014.03 / 315.03
 */

const PERMISSOES = {
    consultar: ['1014.01', '315.01'],
    alterar: ['1014.03', '315.03'],
    testar: ['1014.06', '315.03'],
};
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const FUNCOES = {
    consultar: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)`,
    alterar: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03)`,
    testar: `${CAMINHO_1014} &gt; Marcar Testar conexão (1014.06)`,
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const LOG = {
    tabela: 'integracao_commerceplus', entidade: 'Integração Commerceplus',
    rotulos: {
        ativo: 'Integração ativa', processado_por: 'Processada por', url: 'Endereço da API', usuario: 'Usuário da API', senha: 'Senha da API',
        sincronizar_pedidos: 'Importar os pedidos aprovados', sincronizar_orcamentos: 'Importar os que aguardam pagamento (orçamentos)',
        tipo_recebimento_padrao_id: 'Tipo de recebimento padrão', tipo_recebimento_cartao_id: 'Tipo de recebimento com instituição sem ligação',
        forma_pagamento_padrao_id: 'Forma de pagamento padrão', vendedor_padrao_id: 'Vendedor padrão dos pedidos', setor_pedido_id: 'Setor de estoque dos pedidos',
        tabela_preco_pedido_id: 'Tabela de preços dos pedidos', frete_pedido: 'Modalidade do frete', separar_produtos: 'Separar os produtos ao importar',
        estoque_ao_importar: 'Enviar o estoque dos produtos ao importar', enviar_xml: 'Enviar o XML da nota',
        integrar_estoque: 'Enviar o estoque', calculo_estoque: 'Cálculo do estoque', formula_estoque: 'Fórmula do estoque', setores_estoque: 'Setores de estoque',
        integrar_preco: 'Enviar os preços', tabela_preco_produto_id: 'Tabela de preços enviada', conferencia_noturna: 'Conferência noturna de estoque e preço',
        integrar_produto: 'Enviar o cadastro dos produtos', caracteristica_largura_id: 'Característica da largura', caracteristica_altura_id: 'Característica da altura',
        caracteristica_comprimento_id: 'Característica do comprimento', mpn: 'Código do fabricante (MPN)',
        ftp_servidor: 'Servidor do FTP das fotos', ftp_usuario: 'Usuário do FTP', ftp_senha: 'Senha do FTP', ftp_seguro: 'FTP com conexão segura (TLS)',
        ftp_url_imagens: 'Endereço das imagens',
    },
};
const LOG_PAGAMENTO = {
    tabela: 'integracao_commerceplus_pagamento', entidade: 'Commerceplus: instituição de pagamento',
    rotulos: { forma: 'CNPJ da instituição', descricao: 'Descrição', tipo_recebimento_id: 'Tipo de recebimento', forma_pagamento_id: 'Forma de pagamento' },
};
const SENHAS = [['senha', 'Senha da API', 200], ['ftp_senha', 'Senha do FTP', 200]];
const USUARIOS = [['usuario', 'Usuário da API', 200], ['ftp_usuario', 'Usuário do FTP', 200]];
const FLAGS = ['sincronizar_pedidos', 'sincronizar_orcamentos', 'separar_produtos', 'estoque_ao_importar', 'enviar_xml', 'integrar_estoque', 'integrar_preco',
    'conferencia_noturna', 'integrar_produto', 'ftp_seguro'];

async function temPermissao(req, tipo) {
    for (const codigo of PERMISSOES[tipo]) if (await helper.verificarPermissao(codigo, req.userId)) return true;
    return false;
}
function semPermissao(res, acao, tipo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${FUNCOES[tipo]}</small>`,
        permissao: PERMISSOES[tipo][0],
    });
}
async function empresaExiste(id, req) {
    if (!/^\d+$/.test(String(id))) return false;
    if (req && !(await filiais.liberada(req, Number(id)))) return false;
    return !!(await Empresa.findOne({ where: { codigo: Number(id) }, attributes: ['codigo'] }));
}

function ambiente(conf) {
    return {
        chamadas_liberadas: chamadaPermitida(conf ? conf.urlBase : ''),
        rotina_agendada: cronCommerceplus.ligado(),
        cifra_configurada: configuracao.cifraDisponivel(),
    };
}

async function contagens(empresaId) {
    const um = async (sql) => {
        try {
            const [l] = await db_principal.query(sql, { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) } });
            return Number(l && l.qtd) || 0;
        } catch (e) { return null; }
    };
    return {
        pedidos_pendentes: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_commerceplus WHERE EMPRESA_ID = :empresa AND SITUACAO IN ('P', 'E')`),
        pedidos_com_pendencia: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_commerceplus WHERE EMPRESA_ID = :empresa AND IFNULL(PENDENCIA, '') <> ''`),
        fila: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pendencias_integracao WHERE API = 'COMMERCEPLUS' AND EMPRESA_ID = :empresa`),
        chamadas_com_erro_24h: await um(`SELECT COUNT(*) qtd FROM ${P()}_xlog.log_commerceplus WHERE EMPRESA_ID = :empresa AND (STATUS = 0 OR STATUS >= 400) AND DATA >= DATE_SUB(NOW(), INTERVAL 1 DAY)`),
    };
}

/** Nome do vendedor padrão (para o campo de busca da tela). */
async function nomesDosCodigos(t) {
    if (!(Number(t.vendedor_padrao_id) > 0)) return { vendedor_padrao_nome: '' };
    const [l] = await db_principal.query(`SELECT COALESCE(NULLIF(TRIM(NOME), ''), APELIDO) nome FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`,
        { type: QueryTypes.SELECT, replacements: { c: Number(t.vendedor_padrao_id) } }).catch(() => []);
    return { vendedor_padrao_nome: l ? String(l.nome || '').trim() : '' };
}

const PADRAO = {
    configurado: false, ...configuracao.paraTela(configuracao.montar({ EMPRESA_ID: 0, ATIVO: 'N' }), null),
};

/** Configuração para a tela (sem segredos), também quando a empresa ainda não tem linha. */
async function paraTela(empresaId) {
    const l = await configuracao.linha(empresaId);
    const conf = configuracao.montar(l);
    if (!conf) {
        return { ...PADRAO, empresa_id: Number(empresaId), setores_estoque: [], ambiente: ambiente(null) };
    }
    return {
        configurado: true, ...configuracao.paraTela(conf, l), ambiente: ambiente(conf),
        setores_estoque: (await configuracao.setoresEstoque(conf.id)).map((x) => ({ setor: Number(x.setor), nome: x.nome || '' })),
    };
}

/** Versão para o log de auditoria: as senhas só como "configurada"/"alterada". */
function paraLog(t, trocadas = {}) {
    if (!t || !t.configurado) return null;
    const r = {};
    for (const campo of Object.keys(LOG.rotulos)) r[campo] = t[campo];
    for (const [campo] of SENHAS) r[campo] = trocadas[campo] || (t[`possui_${campo}`] ? 'configurada' : '');
    r.setores_estoque = (t.setores_estoque || []).map((x) => x.setor).join(', ');
    return r;
}

/** Códigos de tipo de recebimento e forma de pagamento que existem (para o 422). */
async function existentes({ tipos = [], formas = [], outros = [] }) {
    const r = { tipos: new Set(), formas: new Set(), outros: [] };
    for (const [codigo, sql, rotulo] of outros) {
        if (!(codigo > 0)) continue;
        const [x] = await db_principal.query(sql, { type: QueryTypes.SELECT, replacements: { c: codigo } });
        if (!x) r.outros.push(`${rotulo} ${codigo} não existe`);
    }
    const t = [...new Set(tipos.map(Number).filter((x) => x > 0))];
    const f = [...new Set(formas.map(Number).filter((x) => x > 0))];
    if (t.length) {
        (await db_principal.query(`SELECT CODIGO c FROM ${P()}_financeiro.tip_rece WHERE CODIGO IN (:t) AND IFNULL(ATIVO, 'S') = 'S'`, { type: QueryTypes.SELECT, replacements: { t } }))
            .forEach((x) => r.tipos.add(Number(x.c)));
    }
    if (f.length) {
        (await db_principal.query(`SELECT CODIGO c FROM ${P()}_publico.cad_fpgt WHERE CODIGO IN (:f) AND IFNULL(ATIVO, 'S') = 'S'`, { type: QueryTypes.SELECT, replacements: { f } }))
            .forEach((x) => r.formas.add(Number(x.c)));
    }
    return r;
}

const inteiroOuNulo = (v) => (v === null || v === undefined || texto(v) === '' ? null : (/^\d+$/.test(texto(v)) ? Number(texto(v)) : NaN));

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Commerceplus', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const dados = await paraTela(req.params.id);
        res.json({ ...dados, ...(await nomesDosCodigos(dados)), contagens: await contagens(req.params.id) });
    } catch (erro) {
        console.error('Erro em commerceplus.obter:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar a integração Commerceplus.' });
    }
};

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Commerceplus', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const antes = await paraTela(empresaId);
        const valor = (campo, atual) => (b[campo] !== undefined ? b[campo] : atual);
        const problemas = [];

        const ativo = texto(valor('ativo', antes.ativo)).toUpperCase() === 'S' ? 'S' : 'N';
        const processadoPor = texto(valor('processado_por', antes.processado_por)).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP';
        const url = texto(valor('url', antes.url));
        if (url && (!/^https?:\/\/[^\s/]+/i.test(url) || url.length > 200)) problemas.push('Endereço da API inválido (comece com https:// e use até 200 caracteres)');
        const usuarios = Object.fromEntries(USUARIOS.map(([c]) => [c, texto(valor(c, antes[c]))]));
        USUARIOS.forEach(([c, r, max]) => { if (usuarios[c].length > max) problemas.push(`${r} aceita no máximo ${max} caracteres`); });
        const codigos = {};
        for (const [campo, rotulo] of [
            ['tipo_recebimento_padrao_id', 'Tipo de recebimento padrão'], ['tipo_recebimento_cartao_id', 'Tipo de recebimento com instituição sem ligação'],
            ['forma_pagamento_padrao_id', 'Forma de pagamento padrão'], ['vendedor_padrao_id', 'Vendedor padrão'], ['setor_pedido_id', 'Setor de estoque dos pedidos'],
            ['tabela_preco_pedido_id', 'Tabela de preços dos pedidos'], ['tabela_preco_produto_id', 'Tabela de preços enviada'],
            ['caracteristica_largura_id', 'Característica da largura'], ['caracteristica_altura_id', 'Característica da altura'],
            ['caracteristica_comprimento_id', 'Característica do comprimento'],
        ]) {
            codigos[campo] = inteiroOuNulo(valor(campo, antes[campo]));
            if (Number.isNaN(codigos[campo])) { problemas.push(`${rotulo}: código inválido`); codigos[campo] = null; }
        }
        const tipoPadrao = codigos.tipo_recebimento_padrao_id;
        const tipoCartao = codigos.tipo_recebimento_cartao_id;
        const formaPadrao = codigos.forma_pagamento_padrao_id;
        const tabelaProduto = codigos.tabela_preco_produto_id;
        const vendedorPadrao = codigos.vendedor_padrao_id;
        const sn = (campo) => (texto(valor(campo, antes[campo])).toUpperCase() === 'S' ? 'S' : 'N');
        const flags = Object.fromEntries(FLAGS.map((c) => [c, sn(c)]));
        const mpn = texto(valor('mpn', antes.mpn)).toUpperCase() === 'IDENTIFICACAO_2' ? 'IDENTIFICACAO_2' : 'IDENTIFICACAO_1';
        const ftpServidor = texto(valor('ftp_servidor', antes.ftp_servidor));
        const ftpUrl = texto(valor('ftp_url_imagens', antes.ftp_url_imagens));
        if (ftpServidor.length > 100 || /\s/.test(ftpServidor)) problemas.push('Servidor do FTP inválido (até 100 caracteres, sem espaços)');
        // Endereço completo (https://...) ou, como no desktop, só a pasta (vira www.<servidor>/<pasta>)
        if (ftpUrl.length > 100 || /\s/.test(ftpUrl)) problemas.push('Endereço das imagens inválido (até 100 caracteres, sem espaços)');
        const fretePedido = texto(valor('frete_pedido', antes.frete_pedido) || 'C').toUpperCase();
        if (!configuracao.FRETES.includes(fretePedido)) problemas.push('Modalidade do frete inválida (C, F, T, R, D ou S)');
        const calculoEstoque = texto(valor('calculo_estoque', antes.calculo_estoque) || 'ESTOQUE_ATUAL').toUpperCase();
        if (!configuracao.CALCULOS_ESTOQUE.includes(calculoEstoque)) problemas.push('Cálculo do estoque inválido (ESTOQUE_ATUAL, ESTOQUE_REAL ou ESTOQUE_CUSTOMIZADO)');
        const formulaEstoque = texto(valor('formula_estoque', antes.formula_estoque));
        if (formulaEstoque.length > 200) problemas.push('Fórmula do estoque aceita no máximo 200 caracteres');
        if (calculoEstoque === 'ESTOQUE_CUSTOMIZADO' && !/fun[A-Za-z]+/.test(formulaEstoque)) problemas.push('Com o estoque customizado, informe a fórmula (ex.: funEstoqueAtual - funProdVenda)');
        // Com a web importando os pedidos, o que a importação exige (a tela pede o mesmo)
        if (ativo === 'S' && processadoPor === 'WEB') {
            if (flags.sincronizar_pedidos !== 'S' && flags.sincronizar_orcamentos !== 'S') problemas.push('Para processar pelo MaestriaTech, ligue a importação dos pedidos aprovados ou a dos que aguardam pagamento');
            if (!(vendedorPadrao > 0)) problemas.push('Para importar pelo MaestriaTech, escolha o vendedor padrão');
            if (!(tipoPadrao > 0)) problemas.push('Para importar pelo MaestriaTech, escolha o tipo de recebimento padrão');
            if (flags.integrar_preco === 'S' && !(tabelaProduto > 0)) problemas.push('Para enviar os preços, escolha a tabela de preços');
        }

        let setoresNovos;
        if (b.setores_estoque !== undefined) {
            setoresNovos = Array.isArray(b.setores_estoque) ? [...new Set(b.setores_estoque.map((x) => Number(x && x.setor !== undefined ? x.setor : x)))] : null;
            if (!setoresNovos || setoresNovos.some((x) => !(x > 0))) { problemas.push('Setores de estoque inválidos'); setoresNovos = []; }
        }
        const novos = {};
        for (const [campo, rotulo, max] of SENHAS) {
            const v = texto(b[campo]);
            if (v.length > max) problemas.push(`${rotulo} aceita no máximo ${max} caracteres`);
            if (v) novos[campo] = v;
        }
        const T_PRECO = `SELECT 1 x FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`;
        const T_SETOR = `SELECT 1 x FROM ${P()}_principal.setores WHERE CODIGO = :c`;
        const T_CARACT = `SELECT 1 x FROM ${P()}_publico.caracteristicas WHERE CODIGO = :c`;
        const ok = await existentes({
            tipos: [tipoPadrao, tipoCartao].filter((x) => x > 0), formas: [formaPadrao].filter((x) => x > 0),
            outros: [
                [tabelaProduto, T_PRECO, 'Tabela de preços'], [codigos.tabela_preco_pedido_id, T_PRECO, 'Tabela de preços dos pedidos'],
                [vendedorPadrao, `SELECT 1 x FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, 'Vendedor'],
                [codigos.setor_pedido_id, T_SETOR, 'Setor de estoque'],
                [codigos.caracteristica_largura_id, T_CARACT, 'Característica'], [codigos.caracteristica_altura_id, T_CARACT, 'Característica'],
                [codigos.caracteristica_comprimento_id, T_CARACT, 'Característica'],
                ...(setoresNovos || []).map((x) => [x, T_SETOR, 'Setor de estoque']),
            ],
        });
        problemas.push(...ok.outros);
        [tipoPadrao, tipoCartao].filter((x) => x > 0 && !ok.tipos.has(x)).forEach((x) => problemas.push(`Tipo de recebimento ${x} não existe ou está inativo`));
        if (formaPadrao > 0 && !ok.formas.has(formaPadrao)) problemas.push(`Forma de pagamento ${formaPadrao} não existe ou está inativa`);

        // Acesso que valerá depois de gravar: o digitado, o da web e, no que faltar, o que o desktop gravou
        const linhaAtual = await configuracao.linha(empresaId);
        const confAtual = configuracao.montar(linhaAtual);
        const credenciais = { ...usuarios, senha: confAtual ? confAtual.senha : '', ftp_senha: confAtual ? confAtual.ftpSenha : '' };
        if (confAtual && confAtual.erroCredenciais) SENHAS.forEach(([c]) => { credenciais[c] = ''; });
        Object.assign(credenciais, novos);
        if (ativo === 'S') {
            const falta = [...(!url ? ['Endereço da API'] : []), ...(!credenciais.usuario ? ['Usuário da API'] : []), ...(!credenciais.senha ? ['Senha da API'] : [])];
            if (falta.length) problemas.push(`Para ligar, informe: ${falta.join(', ')}`);
        }
        if (ftpServidor && (!credenciais.ftp_usuario || !credenciais.ftp_senha)) problemas.push('Com o FTP das fotos, informe o usuário e a senha dele');
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        let cifradas = null;
        try { cifradas = configuracao.cifrarCredenciais(empresaId, credenciais); } catch (erro) {
            return res.status(409).json({ message: erro.message });
        }
        const web = processadoPor === 'WEB';
        const repl = {
            empresa: Number(empresaId), ativo, processado: web ? 'WEB' : null, url: url || null, credenciais: cifradas,
            pedidos: flags.sincronizar_pedidos, orcamentos: flags.sincronizar_orcamentos, tipo: tipoPadrao || null, tipoCartao: tipoCartao || null, forma: formaPadrao || null,
            vendedorPadrao: vendedorPadrao || null, setorPedido: codigos.setor_pedido_id || null, tabelaPedido: codigos.tabela_preco_pedido_id || null, fretePedido,
            separar: flags.separar_produtos, estoqueImportar: flags.estoque_ao_importar, xml: flags.enviar_xml, integrarEstoque: flags.integrar_estoque,
            calculoEstoque, formulaEstoque: formulaEstoque || null, integrarPreco: flags.integrar_preco, tabelaProduto: tabelaProduto || null,
            conferencia: flags.conferencia_noturna, integrarProduto: flags.integrar_produto, largura: codigos.caracteristica_largura_id || null,
            altura: codigos.caracteristica_altura_id || null, comprimento: codigos.caracteristica_comprimento_id || null, mpn,
            ftpServidor: ftpServidor || null, ftpSeguro: flags.ftp_seguro, ftpUrl: ftpUrl || null,
        };
        // Com a web processando, a automação do desktop (serviço do Windows) é desligada para não importar em dobro.
        // O acesso gravado pelo desktop (USER, PASSWORD e o do FTP) não é tocado: o da web fica cifrado em CREDENCIAIS_WEB.
        const sets = `ATIVO = :ativo, PROCESSADO_POR = :processado, URL = :url, CREDENCIAIS_WEB = :credenciais,
            SINCRONIZAR_PEDIDOS = :pedidos, SINCRONIZAR_ORCAMENTOS = :orcamentos, TIPO_RECEBIMENTO_PEDIDO_ID = :tipo, TIPO_RECEBIMEN_CARTAO_PEDIDO_ID = :tipoCartao,
            FORMA_PAGAMENTO_PEDIDO_ID = :forma, VENDEDOR_PADRAO_ID = :vendedorPadrao, SETOR_PEDIDO_ID = :setorPedido, TABELA_PRECO_PEDIDO_ID = :tabelaPedido,
            FRETE_PEDIDO = :fretePedido, SEPARAR_PRODUTOS_PEDIDO = :separar, INTEGRA_ESTOQUE_SINCRONIZAR_PED = :estoqueImportar, ENVIAR_XML = :xml,
            INTEGRAR_ESTOQUE = :integrarEstoque, SINCRONIZAR_ESTOQUE = :calculoEstoque, FORMULA_ESTOQUE = :formulaEstoque, INTEGRAR_PRECO = :integrarPreco,
            TABELA_PRECO_PRODUTO_ID = :tabelaProduto, CONFERENCIA_NOTURNA = :conferencia, INTEGRAR_PRODUTO = :integrarProduto,
            CARACTERISTICA_LARGURA_ID = :largura, CARACTERISTICA_ALTURA_ID = :altura, CARACTERISTICA_COMPRIMENTO_ID = :comprimento, NPM = :mpn,
            SERVIDOR_FTP = :ftpServidor, TLS_SERVIDOR_FTP = :ftpSeguro, SSL_SERVIDOR_FTP = :ftpSeguro, URL_IMAGENS_FTP = :ftpUrl,
            ${web ? "INTEGRACAO_AUTOMATICA = 'N'," : ''} DATA_ALTERACAO_WEB = NOW()`;
        await db_principal.transaction(async (t) => {
            let integracaoId = linhaAtual ? linhaAtual.ID : null;
            if (!linhaAtual) {
                await db_principal.query(`INSERT INTO ${P()}_principal.integracao_commerceplus (EMPRESA_ID, ATIVO) VALUES (:empresa, 'N')`, { type: QueryTypes.INSERT, replacements: repl, transaction: t });
                const [nova] = await db_principal.query(`SELECT ID FROM ${P()}_principal.integracao_commerceplus WHERE EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, { type: QueryTypes.SELECT, replacements: repl, transaction: t });
                integracaoId = nova.ID;
            }
            await db_principal.query(`UPDATE ${P()}_principal.integracao_commerceplus SET ${sets} WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...repl, id: integracaoId }, transaction: t });
            // Lista do desktop: trocada inteira quando vem na tela
            if (setoresNovos) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_commerceplus_setor_e WHERE INTEGRACAO_COMMERCEPLUS_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const setor of setoresNovos) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.integracao_commerceplus_setor_e (INTEGRACAO_COMMERCEPLUS_ID, SETOR_ESTOQUE_ID) VALUES (:id, :setor)`, { replacements: { id: integracaoId, setor }, transaction: t });
                }
            }
        });
        const depois = await paraTela(empresaId);
        const trocados = Object.fromEntries(Object.keys(novos).map((k) => [k, antes[`possui_${k}`] ? 'alterada' : 'configurada']));
        await auditoria.registrar(req, {
            ...LOG, registroId: Number(empresaId), acao: linhaAtual ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linhaAtual ? paraLog(antes) : null, depois: paraLog(depois, trocados),
        });
        if (ativo === 'S') {
            await require('../parametro/integracoes').registrarAtivacao(req, Number(empresaId), 'commerceplus')
                .catch((e) => console.error('Commerceplus: falha ao registrar a ativação na loja de integrações:', e.message));
        }
        res.json({ message: 'Integração Commerceplus salva.', data: depois });
    } catch (erro) {
        if (erro instanceof configuracao.ErroConfiguracao) return res.status(409).json({ message: erro.message });
        console.error('Erro em commerceplus.salvar:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar a integração Commerceplus.' });
    }
};

/** Testa a conexão com o que está gravado e o que veio na tela (campos vazios usam os gravados). Só consultas. */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração Commerceplus', 'testar');
    const b = req.body || {};
    const empresaId = b.empresa_id ?? b.empresa ?? req.query.empresa;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const gravada = (await configuracao.configuracao(empresaId)) || configuracao.montar({ EMPRESA_ID: empresaId, ATIVO: 'N' });
        const url = texto(b.url) || gravada.url;
        if (url && !/^https?:\/\//i.test(url)) return res.status(422).json({ message: 'Revise os campos: Endereço da API inválido.', campos: ['Endereço da API inválido'] });
        const informado = (campo, atual) => (b[campo] === undefined ? atual : texto(b[campo]));
        const conf = {
            ...gravada, url, urlBase: configuracao.urlBase(url),
            usuario: texto(b.usuario) || gravada.usuario, senha: texto(b.senha) || gravada.senha,
            ftpServidor: informado('ftp_servidor', gravada.ftpServidor), ftpUsuario: texto(b.ftp_usuario) || gravada.ftpUsuario,
            ftpSenha: texto(b.ftp_senha) || gravada.ftpSenha, ftpUrlImagens: informado('ftp_url_imagens', gravada.ftpUrlImagens),
            ftpSeguro: b.ftp_seguro === undefined ? gravada.ftpSeguro : texto(b.ftp_seguro).toUpperCase() === 'S',
        };
        res.json(await testarConexao(conf));
    } catch (erro) {
        console.error('Erro em commerceplus.testar:', erro.message);
        res.status(500).json({ message: 'Erro ao testar a integração Commerceplus.' });
    }
};

// ------------------------------------------------------------------------------------------- canais e tipos de frete

/*
 * Cadastros do desktop que a importação usa e que ficam no fornecedor (Fornecedores > Marketplaces e campo "Commerceplus"
 * da transportadora). Regras e gravação: services/integracao/commerceplus/ligacoes.js (o mesmo da ligação feita na lista
 * de pedidos). Valem para todas as empresas (como no desktop: as tabelas não têm empresa).
 */
module.exports.canais = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Commerceplus', 'consultar');
        res.json({ canais: await ligacoes.listarCanais(), envios: await ligacoes.listarEnvios() });
    } catch (erro) {
        console.error('Erro em commerceplus.canais:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar os canais de venda e os tipos de frete da Commerceplus.' });
    }
};

/**
 * Grava as duas listas inteiras: { canais: [{ canal, fornecedor }], envios: [{ forma_envio, fornecedor }] }.
 * Lista ausente fica como está. Tudo numa transação; 422 com todos os problemas.
 */
module.exports.salvarCanais = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Commerceplus', 'alterar');
    try {
        const { canais, envios, problemas } = ligacoes.validar(req.body || {});
        problemas.push(...await ligacoes.inexistentes([...(canais || []), ...(envios || [])].map((x) => x.fornecedor)));
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });
        const alteracoes = await ligacoes.salvarListas(req, { canais, envios });
        res.json({
            message: `Canais de venda e tipos de frete da Commerceplus salvos (${alteracoes} alteração(ões)).`,
            canais: await ligacoes.listarCanais(), envios: await ligacoes.listarEnvios(), alteracoes,
        });
    } catch (erro) {
        console.error('Erro em commerceplus.salvarCanais:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar os canais de venda e os tipos de frete da Commerceplus.' });
    }
};

// ------------------------------------------------------------------------------------------- de-para de pagamento

/** Fornecedor do SAX com o CNPJ de cada instituição: é ele que vai no pedido como intermediador do pagamento (null = sem cadastro). */
async function comFornecedor(lista) {
    const { fornecedorPorCnpj } = require('../../services/integracao/commerceplus/pedidos');
    const saida = [];
    for (const x of lista) saida.push({ ...x, fornecedor: (await fornecedorPorCnpj(x.forma)) || null });
    return saida;
}

module.exports.pagamentos = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Commerceplus', 'consultar');
        const empresaId = req.params.id;
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(empresaId);
        const lista = await comFornecedor(await configuracao.deparaPagamentos(empresaId));
        let semDepara = [];
        try {
            semDepara = await db_principal.query(`SELECT p.FORMA_PAGAMENTO forma, COUNT(*) pedidos FROM ${P()}_principal.pedido_commerceplus p
                WHERE p.EMPRESA_ID = :empresa AND IFNULL(p.FORMA_PAGAMENTO, '') <> ''
                  AND NOT EXISTS (SELECT 1 FROM ${P()}_principal.integracao_commerceplus_pagamento d WHERE d.EMPRESA_ID = p.EMPRESA_ID AND d.FORMA = p.FORMA_PAGAMENTO)
                GROUP BY p.FORMA_PAGAMENTO ORDER BY pedidos DESC LIMIT 50`, { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) } });
        } catch (e) { semDepara = []; }
        res.json({
            empresa_id: Number(empresaId),
            tipo_recebimento_padrao_id: conf ? conf.tipoRecebimentoPadrao : null,
            data: lista,
            formas_sem_depara: await comFornecedor(semDepara.map((x) => ({ forma: x.forma, pedidos: Number(x.pedidos) }))),
        });
    } catch (erro) {
        console.error('Erro em commerceplus.pagamentos:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar o de-para de pagamentos da Commerceplus.' });
    }
};

module.exports.salvarPagamentos = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Commerceplus', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const entrada = Array.isArray(b.formas) ? b.formas : null;
        const problemas = [];
        if (!entrada) problemas.push('Envie a lista de instituições (formas: [...])');
        const itens = (entrada || []).map((m, i) => ({
            linha: i + 1, forma: documentos.limpar(m && m.forma), descricao: texto(m && m.descricao).slice(0, 100) || null,
            tipo_recebimento_id: inteiroOuNulo(m && m.tipo_recebimento_id), forma_pagamento_id: inteiroOuNulo(m && m.forma_pagamento_id),
        }));
        const vistos = new Map();
        for (const it of itens) {
            const nome = it.forma ? documentos.formatar(it.forma) : `linha ${it.linha}`;
            if (!it.forma) problemas.push(`Linha ${it.linha}: informe o CNPJ da instituição de pagamento`);
            else if (!documentos.cnpjValido(it.forma)) problemas.push(`${nome}: CNPJ da instituição inválido`);
            const chave = it.forma.toLowerCase();
            if (it.forma && vistos.has(chave)) problemas.push(`${nome}: instituição repetida (linhas ${vistos.get(chave)} e ${it.linha})`);
            if (it.forma) vistos.set(chave, it.linha);
            if (!it.tipo_recebimento_id || Number.isNaN(it.tipo_recebimento_id)) problemas.push(`${nome}: informe o tipo de recebimento`);
            if (Number.isNaN(it.forma_pagamento_id)) problemas.push(`${nome}: forma de pagamento do MaestriaTech inválida`);
        }
        const tipoPadrao = b.tipo_recebimento_padrao_id !== undefined ? inteiroOuNulo(b.tipo_recebimento_padrao_id) : undefined;
        if (Number.isNaN(tipoPadrao)) problemas.push('Tipo de recebimento padrão inválido');
        const ok = await existentes({
            tipos: [...itens.map((i) => i.tipo_recebimento_id), tipoPadrao].filter((x) => x > 0),
            formas: itens.map((i) => i.forma_pagamento_id).filter((x) => x > 0),
        });
        for (const it of itens) {
            if (it.tipo_recebimento_id > 0 && !ok.tipos.has(it.tipo_recebimento_id)) problemas.push(`${it.forma ? documentos.formatar(it.forma) : `Linha ${it.linha}`}: tipo de recebimento ${it.tipo_recebimento_id} não existe ou está inativo`);
            if (it.forma_pagamento_id > 0 && !ok.formas.has(it.forma_pagamento_id)) problemas.push(`${it.forma ? documentos.formatar(it.forma) : `Linha ${it.linha}`}: forma de pagamento ${it.forma_pagamento_id} não existe ou está inativa`);
        }
        if (tipoPadrao > 0 && !ok.tipos.has(tipoPadrao)) problemas.push(`Tipo de recebimento padrão ${tipoPadrao} não existe ou está inativo`);
        const linhaConf = await configuracao.linha(empresaId);
        if (tipoPadrao !== undefined && !linhaConf) problemas.push('Grave a conexão da integração antes do tipo de recebimento padrão');
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        const antes = await configuracao.deparaPagamentos(empresaId);
        const porForma = new Map(antes.map((a) => [a.forma.toLowerCase(), a]));
        const usuario = Number(req.userId) || null;
        const logs = [];
        await db_principal.transaction(async (t) => {
            for (const it of itens) {
                const atual = porForma.get(it.forma.toLowerCase());
                const novo = { forma: it.forma, descricao: it.descricao, tipo_recebimento_id: it.tipo_recebimento_id, forma_pagamento_id: it.forma_pagamento_id || null };
                if (atual) {
                    porForma.delete(it.forma.toLowerCase());
                    const velho = { forma: atual.forma, descricao: atual.descricao, tipo_recebimento_id: atual.tipo_recebimento_id, forma_pagamento_id: atual.forma_pagamento_id };
                    if (JSON.stringify(velho) === JSON.stringify(novo)) continue;
                    await db_principal.query(`UPDATE ${P()}_principal.integracao_commerceplus_pagamento SET FORMA = :forma, DESCRICAO = :descricao,
                        TIPO_RECEBIMENTO_ID = :tipo, FORMA_PAGAMENTO_ID = :formaSax, USUARIO_ID = :usuario, DATA_ALTERACAO = NOW() WHERE ID = :id`, {
                        type: QueryTypes.UPDATE, transaction: t,
                        replacements: { forma: it.forma, descricao: it.descricao, tipo: it.tipo_recebimento_id, formaSax: it.forma_pagamento_id || null, usuario, id: atual.id },
                    });
                    logs.push({ registroId: atual.id, acao: 'A', antes: velho, depois: novo, descricao: it.forma });
                } else {
                    const [id] = await db_principal.query(`INSERT INTO ${P()}_principal.integracao_commerceplus_pagamento
                        (EMPRESA_ID, FORMA, DESCRICAO, TIPO_RECEBIMENTO_ID, FORMA_PAGAMENTO_ID, USUARIO_ID, DATA_ALTERACAO)
                        VALUES (:empresa, :forma, :descricao, :tipo, :formaSax, :usuario, NOW())`, {
                        type: QueryTypes.INSERT, transaction: t,
                        replacements: { empresa: Number(empresaId), forma: it.forma, descricao: it.descricao, tipo: it.tipo_recebimento_id, formaSax: it.forma_pagamento_id || null, usuario },
                    });
                    logs.push({ registroId: id, acao: 'I', antes: null, depois: novo, descricao: it.forma });
                }
            }
            for (const restante of porForma.values()) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_commerceplus_pagamento WHERE ID = :id`, { type: QueryTypes.DELETE, transaction: t, replacements: { id: restante.id } });
                logs.push({
                    registroId: restante.id, acao: 'E', descricao: restante.forma, depois: null,
                    antes: { forma: restante.forma, descricao: restante.descricao, tipo_recebimento_id: restante.tipo_recebimento_id, forma_pagamento_id: restante.forma_pagamento_id },
                });
            }
            if (tipoPadrao !== undefined && linhaConf && (Number(linhaConf.TIPO_RECEBIMENTO_PEDIDO_ID) || null) !== (tipoPadrao || null)) {
                await db_principal.query(`UPDATE ${P()}_principal.integracao_commerceplus SET TIPO_RECEBIMENTO_PEDIDO_ID = :tipo, DATA_ALTERACAO_WEB = NOW() WHERE ID = :id`,
                    { type: QueryTypes.UPDATE, transaction: t, replacements: { tipo: tipoPadrao || null, id: linhaConf.ID } });
                logs.push({
                    log: LOG, registroId: Number(empresaId), acao: 'A', descricao: `empresa ${empresaId}`,
                    antes: { tipo_recebimento_padrao_id: Number(linhaConf.TIPO_RECEBIMENTO_PEDIDO_ID) || null }, depois: { tipo_recebimento_padrao_id: tipoPadrao || null },
                });
            }
        });
        for (const l of logs) {
            const { log = LOG_PAGAMENTO, ...resto } = l;
            await auditoria.registrar(req, { ...log, ...resto, descricao: log === LOG ? resto.descricao : `empresa ${empresaId}: ${resto.descricao}` });
        }
        const lista = await comFornecedor(await configuracao.deparaPagamentos(empresaId));
        res.json({ message: `De-para de pagamentos salvo (${lista.length} instituição(ões)).`, data: lista, alteracoes: logs.length });
    } catch (erro) {
        console.error('Erro em commerceplus.salvarPagamentos:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar o de-para de pagamentos da Commerceplus.' });
    }
};

module.exports.PERMISSOES = PERMISSOES;
module.exports.temPermissao = temPermissao;
module.exports.empresaExiste = empresaExiste;
