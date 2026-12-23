const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/tray/configuracao');
const { chamadaPermitida, criarCliente, ErroTray } = require('../../services/integracao/tray/cliente_http');
const { testarConexao, situacoes } = require('../../services/integracao/tray/conexao');
const acesso = require('../../services/integracao/tray/acesso');
const ligacoes = require('../../services/integracao/tray/ligacoes');
const cronTray = require('../../services/integracao/tray/cron');

/*
 * Integração Tray — configuração por empresa. Tabela do desktop ${DB_PREFIX}_principal.integracao_tray (+ colunas da web),
 * lista do desktop integracao_tray_setor_estoq (setores do estoque) e integracao_tray_pagamento (só da web: forma de
 * pagamento da loja → tipo de recebimento).
 *
 *   GET  /integracao/tray/empresa/:id              configuração (nenhum segredo volta)                1014.01 / 315.01
 *   PUT  /integracao/tray/empresa/:id              grava (senha do FTP vazia mantém a atual)          1014.03 / 315.03
 *   POST /integracao/tray/empresa/:id/autorizar    { codigo } troca o código da loja pelo acesso      1014.03 / 315.03
 *   GET  /integracao/tray/empresa/:id/situacoes    situações de pedido que existem na loja            1014.01 / 315.01
 *   POST /integracao/tray/testar                   testa com o gravado + o digitado (só consultas)    1014.06 / 315.03
 *   GET  /integracao/tray/empresa/:id/pagamentos   de-para forma de pagamento → tipo de recebimento   1014.01 / 315.01
 *   PUT  /integracao/tray/empresa/:id/pagamentos   grava a lista inteira do de-para + tipo padrão     1014.03 / 315.03
 *   GET  /integracao/tray/canais                   canais (intermediador) e formas de entrega         1014.01 / 315.01
 *   PUT  /integracao/tray/canais                   grava as duas listas inteiras                      1014.03 / 315.03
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
    tabela: 'integracao_tray', entidade: 'Integração Tray',
    rotulos: {
        ativo: 'Integração ativa', processado_por: 'Processada por', url: 'Endereço da loja', acesso: 'Acesso à loja',
        sincronizar_pedidos: 'Importar pedidos', status_pedido: 'Situações que entram como pedido',
        sincronizar_orcamentos: 'Importar orçamentos', status_orcamento: 'Situações que entram como orçamento', verificar_cancelados: 'Cancelar no MaestriaTech os pedidos cancelados na loja',
        tipo_recebimento_padrao_id: 'Tipo de recebimento padrão', forma_pagamento_padrao_id: 'Forma de pagamento padrão', vendedor_padrao_id: 'Vendedor padrão dos pedidos',
        filial_padrao_id: 'Empresa dos pedidos', tipo_pedido_id: 'Tipo de pedido', setor_pedido_id: 'Setor de estoque dos pedidos', frete_pedido: 'Modalidade do frete',
        separar_produtos: 'Marcar os produtos como separados', estoque_ao_importar: 'Enviar o estoque dos produtos ao importar', vinculo_sku: 'Referência da loja corresponde a',
        status_enviado_id: 'Situação de pedido enviado', enviado_ao_faturar: 'Marcar como enviado ao faturar',
        gerar_compra: 'Gerar o pedido de compra automático', filial_compra: 'Empresa do pedido de compra', comprador_compra_id: 'Comprador do pedido de compra',
        integrar_estoque: 'Enviar o estoque', calculo_estoque: 'Cálculo do estoque', formula_estoque: 'Fórmula do estoque', setores_estoque: 'Setores de estoque',
        integrar_preco: 'Enviar os preços', tabela_preco_produto_id: 'Tabela de preços enviada', conferencia_noturna: 'Conferência noturna de estoque e preço',
        integrar_produto: 'Enviar o cadastro dos produtos', integrar_descricao: 'Atualizar a descrição na loja', integrar_foto: 'Enviar as fotos', fator_peso: 'Fator do peso',
        caracteristica_largura_id: 'Característica da largura', caracteristica_altura_id: 'Característica da altura', caracteristica_comprimento_id: 'Característica do comprimento',
        ftp_servidor: 'Servidor do FTP das fotos', ftp_usuario: 'Usuário do FTP', ftp_senha: 'Senha do FTP', ftp_seguro: 'FTP com conexão segura (TLS)', ftp_url_imagens: 'Endereço das imagens',
    },
};
const LOG_PAGAMENTO = {
    tabela: 'integracao_tray_pagamento', entidade: 'Tray: forma de pagamento da loja',
    rotulos: { forma: 'Forma de pagamento na loja', descricao: 'Descrição', tipo_recebimento_id: 'Tipo de recebimento', forma_pagamento_id: 'Forma de pagamento' },
};
const FLAGS = ['sincronizar_pedidos', 'sincronizar_orcamentos', 'verificar_cancelados', 'separar_produtos', 'estoque_ao_importar', 'enviado_ao_faturar', 'gerar_compra', 'integrar_estoque',
    'integrar_preco', 'conferencia_noturna', 'integrar_produto', 'integrar_descricao', 'integrar_foto', 'ftp_seguro'];
const TAMANHO_SITUACOES = 100; // STATUS_PEDIDO e STATUS_ORCAMENTO (varchar 100 do desktop)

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
        rotina_agendada: cronTray.ligado(),
        cifra_configurada: configuracao.cifraDisponivel(),
        aplicativo_configurado: !!configuracao.aplicativo(),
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
        pedidos_pendentes: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_tray WHERE EMPRESA_ID = :empresa AND SITUACAO IN ('P', 'E')`),
        pedidos_com_pendencia: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_tray WHERE EMPRESA_ID = :empresa AND IFNULL(PENDENCIA, '') <> ''`),
        compras_com_erro: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_tray WHERE EMPRESA_ID = :empresa AND COMPRA_SITUACAO = 'ERRO'`),
        fila: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pendencias_integracao WHERE API = 'TRAY' AND EMPRESA_ID = :empresa`),
        chamadas_com_erro_24h: await um(`SELECT COUNT(*) qtd FROM ${P()}_xlog.log_tray WHERE EMPRESA_ID = :empresa AND (STATUS = 0 OR STATUS >= 400) AND DATA >= DATE_SUB(NOW(), INTERVAL 1 DAY)`),
    };
}

/** Nomes do vendedor padrão e do comprador (para os campos de busca da tela). */
async function nomesDosCodigos(t) {
    const codigos = [t.vendedor_padrao_id, t.comprador_compra_id].map(Number).filter((c) => c > 0);
    const linhas = codigos.length ? await db_principal.query(`SELECT CODIGO codigo, TRIM(COALESCE(NULLIF(TRIM(NOME), ''), APELIDO)) nome FROM ${P()}_publico.cad_vend WHERE CODIGO IN (:codigos)`,
        { type: QueryTypes.SELECT, replacements: { codigos } }).catch(() => []) : [];
    const nome = (c) => (linhas.find((l) => Number(l.codigo) === Number(c)) || {}).nome || '';
    return { vendedor_padrao_nome: nome(t.vendedor_padrao_id), comprador_compra_nome: nome(t.comprador_compra_id) };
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

/** Versão para o log de auditoria: a senha do FTP só como "configurada"/"alterada". */
function paraLog(t, senha = '') {
    if (!t || !t.configurado) return null;
    const r = {};
    for (const campo of Object.keys(LOG.rotulos)) r[campo] = t[campo];
    delete r.acesso;
    r.ftp_senha = senha || (t.possui_ftp_senha ? 'configurada' : '');
    r.status_pedido = (t.status_pedido || []).join(', ');
    r.status_orcamento = (t.status_orcamento || []).join(', ');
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
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Tray', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const dados = await paraTela(req.params.id);
        res.json({ ...dados, ...(await nomesDosCodigos(dados)), contagens: await contagens(req.params.id) });
    } catch (erro) {
        console.error('Erro em tray.obter:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar a integração Tray.' });
    }
};

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Tray', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const antes = await paraTela(empresaId);
        const valor = (campo, atual) => (b[campo] !== undefined ? b[campo] : atual);
        const problemas = [];

        const ativo = texto(valor('ativo', antes.ativo)).toUpperCase() === 'S' ? 'S' : 'N';
        const processadoPor = texto(valor('processado_por', antes.processado_por)).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP';
        const web = processadoPor === 'WEB';
        const url = texto(valor('url', antes.url));
        if (url && (!/^https?:\/\/[^\s/]+/i.test(url) || url.length > 200)) problemas.push('Endereço da loja inválido (comece com https:// e use até 200 caracteres)');
        const codigos = {};
        for (const [campo, rotulo] of [
            ['tipo_recebimento_padrao_id', 'Tipo de recebimento padrão'], ['forma_pagamento_padrao_id', 'Forma de pagamento padrão'], ['vendedor_padrao_id', 'Vendedor padrão'],
            ['filial_padrao_id', 'Empresa dos pedidos'], ['tipo_pedido_id', 'Tipo de pedido'], ['setor_pedido_id', 'Setor de estoque dos pedidos'], ['status_enviado_id', 'Situação de pedido enviado'],
            ['comprador_compra_id', 'Comprador do pedido de compra'], ['tabela_preco_produto_id', 'Tabela de preços enviada'],
            ['caracteristica_largura_id', 'Característica da largura'], ['caracteristica_altura_id', 'Característica da altura'], ['caracteristica_comprimento_id', 'Característica do comprimento'],
        ]) {
            codigos[campo] = inteiroOuNulo(valor(campo, antes[campo]));
            if (Number.isNaN(codigos[campo]) || codigos[campo] > 2147483647) { problemas.push(`${rotulo}: código inválido`); codigos[campo] = null; }
        }
        const tipoPadrao = codigos.tipo_recebimento_padrao_id;
        const formaPadrao = codigos.forma_pagamento_padrao_id;
        const sn = (campo) => (texto(valor(campo, antes[campo])).toUpperCase() === 'S' ? 'S' : 'N');
        const flags = Object.fromEntries(FLAGS.map((c) => [c, sn(c)]));
        const situacoesDe = (campo, rotulo) => {
            const v = valor(campo, antes[campo]) || [];
            const lista = [...new Map((Array.isArray(v) ? v : String(v).split(',')).map(texto).filter(Boolean).map((x) => [x.toUpperCase(), x])).values()];
            if (lista.some((x) => x.includes(','))) problemas.push(`${rotulo}: a situação não pode ter vírgula no nome`);
            if (lista.join(',').length > TAMANHO_SITUACOES) problemas.push(`${rotulo}: a lista passa de ${TAMANHO_SITUACOES} caracteres (escolha menos situações)`);
            return lista;
        };
        const statusPedido = situacoesDe('status_pedido', 'Situações que entram como pedido');
        const statusOrcamento = situacoesDe('status_orcamento', 'Situações que entram como orçamento');
        const nasDuas = statusPedido.filter((x) => statusOrcamento.some((y) => y.toUpperCase() === x.toUpperCase()));
        if (nasDuas.length) problemas.push(`Situação escolhida para pedido e para orçamento: ${nasDuas.join(', ')}`);
        const vinculoSku = texto(valor('vinculo_sku', antes.vinculo_sku) || 'CODIGO').toUpperCase();
        if (!configuracao.VINCULOS_SKU.includes(vinculoSku)) problemas.push('Referência da loja inválida (CODIGO, IDENTIFICACAO_1 ou IDENTIFICACAO_2)');
        const filialCompra = texto(valor('filial_compra', antes.filial_compra) || 'FILIAL_PEDIDO_VENDA').toUpperCase();
        if (!configuracao.FILIAIS_COMPRA.includes(filialCompra)) problemas.push('Empresa do pedido de compra inválida (FILIAL_PEDIDO_VENDA ou FILIAL_SETOR_ESTOQUE)');
        const fatorPeso = Number(texto(valor('fator_peso', antes.fator_peso)).replace(',', '.')) || 0;
        if (!(fatorPeso > 0 && fatorPeso < 10000000)) problemas.push('Fator do peso inválido (maior que zero)');
        const ftpServidor = texto(valor('ftp_servidor', antes.ftp_servidor));
        const ftpUsuario = texto(valor('ftp_usuario', antes.ftp_usuario));
        const ftpSenha = texto(b.ftp_senha);
        const ftpUrl = texto(valor('ftp_url_imagens', antes.ftp_url_imagens));
        if (ftpServidor.length > 100 || /\s/.test(ftpServidor)) problemas.push('Servidor do FTP inválido (até 100 caracteres, sem espaços)');
        if (ftpUsuario.length > 200 || ftpSenha.length > 200) problemas.push('Usuário e senha do FTP aceitam no máximo 200 caracteres');
        // Endereço completo (https://...) ou, como no desktop, só a pasta (vira www.<servidor>/<pasta>)
        if (ftpUrl.length > 100 || /\s/.test(ftpUrl)) problemas.push('Endereço das imagens inválido (até 100 caracteres, sem espaços)');
        const fretePedido = texto(valor('frete_pedido', antes.frete_pedido) || 'C').toUpperCase();
        if (!configuracao.FRETES.includes(fretePedido)) problemas.push('Modalidade do frete inválida (C, F, T, R, D ou S)');
        const calculoEstoque = texto(valor('calculo_estoque', antes.calculo_estoque) || 'ESTOQUE_ATUAL').toUpperCase();
        if (!configuracao.CALCULOS_ESTOQUE.includes(calculoEstoque)) problemas.push('Cálculo do estoque inválido (ESTOQUE_ATUAL, ESTOQUE_REAL ou ESTOQUE_CUSTOMIZADO)');
        const formulaEstoque = texto(valor('formula_estoque', antes.formula_estoque));
        if (formulaEstoque.length > 200) problemas.push('Fórmula do estoque aceita no máximo 200 caracteres');
        if (calculoEstoque === 'ESTOQUE_CUSTOMIZADO' && !/fun[A-Za-z]+/.test(formulaEstoque)) problemas.push('Com o estoque customizado, informe a fórmula (ex.: funEstoqueAtual - funProdVenda)');
        if (ativo === 'S' && !url) problemas.push('Para ligar, informe o endereço da loja');
        // Com a web processando, o que a importação e o envio exigem (a tela pede o mesmo)
        if (ativo === 'S' && web) {
            const importa = flags.sincronizar_pedidos === 'S' || flags.sincronizar_orcamentos === 'S';
            if (flags.sincronizar_pedidos === 'S' && !statusPedido.length) problemas.push('Escolha as situações da loja que entram como pedido');
            if (flags.sincronizar_orcamentos === 'S' && !statusOrcamento.length) problemas.push('Escolha as situações da loja que entram como orçamento');
            if (importa && !(codigos.vendedor_padrao_id > 0)) problemas.push('Para importar os pedidos, escolha o vendedor padrão');
            if (importa && !(tipoPadrao > 0)) problemas.push('Para importar os pedidos, escolha o tipo de recebimento padrão');
            if (flags.integrar_preco === 'S' && !(codigos.tabela_preco_produto_id > 0)) problemas.push('Para enviar os preços, escolha a tabela de preços');
            if (flags.enviado_ao_faturar === 'S' && !(codigos.status_enviado_id > 0)) problemas.push('Para marcar como enviado ao faturar, escolha a situação de pedido enviado');
            if (flags.gerar_compra === 'S' && !(codigos.comprador_compra_id > 0)) problemas.push('Para gerar o pedido de compra, escolha o comprador');
        }

        let setoresNovos;
        if (b.setores_estoque !== undefined) {
            setoresNovos = Array.isArray(b.setores_estoque) ? [...new Set(b.setores_estoque.map((x) => Number(x && x.setor !== undefined ? x.setor : x)))] : null;
            if (!setoresNovos || setoresNovos.some((x) => !(x > 0))) { problemas.push('Setores de estoque inválidos'); setoresNovos = []; }
        }
        const T_PRECO = `SELECT 1 x FROM ${P()}_publico.tab_precos WHERE CODIGO = :c`;
        const T_SETOR = `SELECT 1 x FROM ${P()}_principal.setores WHERE CODIGO = :c`;
        const T_CARACT = `SELECT 1 x FROM ${P()}_publico.caracteristicas WHERE CODIGO = :c`;
        const vendedorSql = `SELECT 1 x FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`;
        const ok = await existentes({
            tipos: [tipoPadrao].filter((x) => x > 0), formas: [formaPadrao].filter((x) => x > 0),
            outros: [
                [codigos.tabela_preco_produto_id, T_PRECO, 'Tabela de preços'], [codigos.vendedor_padrao_id, vendedorSql, 'Vendedor'], [codigos.comprador_compra_id, vendedorSql, 'Comprador'],
                [codigos.filial_padrao_id, `SELECT 1 x FROM ${P()}_principal.empresas WHERE FILIAL = :c`, 'Empresa'],
                [codigos.tipo_pedido_id, `SELECT 1 x FROM ${P()}_publico.tipos_pedidos WHERE CODIGO = :c`, 'Tipo de pedido'],
                [codigos.setor_pedido_id, T_SETOR, 'Setor de estoque'],
                [codigos.caracteristica_largura_id, T_CARACT, 'Característica'], [codigos.caracteristica_altura_id, T_CARACT, 'Característica'],
                [codigos.caracteristica_comprimento_id, T_CARACT, 'Característica'],
                ...(setoresNovos || []).map((x) => [x, T_SETOR, 'Setor de estoque']),
            ],
        });
        problemas.push(...ok.outros);
        if (tipoPadrao > 0 && !ok.tipos.has(tipoPadrao)) problemas.push(`Tipo de recebimento ${tipoPadrao} não existe ou está inativo`);
        if (formaPadrao > 0 && !ok.formas.has(formaPadrao)) problemas.push(`Forma de pagamento ${formaPadrao} não existe ou está inativa`);
        if (codigos.filial_padrao_id > 0 && codigos.filial_padrao_id !== antes.filial_padrao_id && !(await filiais.liberada(req, codigos.filial_padrao_id))) problemas.push(`Empresa ${codigos.filial_padrao_id} não liberada para você`);

        const linhaAtual = await configuracao.linha(empresaId);
        const confAtual = configuracao.montar(linhaAtual);
        const temSenha = !!ftpSenha || !!(confAtual && confAtual.ftpSenha);
        if (ftpServidor && (!ftpUsuario || !temSenha)) problemas.push('Com o FTP das fotos, informe o usuário e a senha dele');
        // Segredos que mudam: FTP digitado; o acesso da web sai quando a loja muda ou quando a empresa volta para o desktop
        const segredos = {};
        if (ftpUsuario !== (confAtual ? confAtual.ftpUsuario : '')) segredos.ftp_usuario = ftpUsuario;
        if (ftpSenha) segredos.ftp_senha = ftpSenha;
        const outraLoja = !!confAtual && !!confAtual.urlBase && configuracao.urlBase(url) !== confAtual.urlBase;
        const perdeAcesso = !!confAtual && confAtual.acesso.origem === 'WEB' && (outraLoja || !web);
        if (perdeAcesso) Object.assign(segredos, { access_token: '', access_validade: '', refresh_token: '', refresh_validade: '' });
        if ((segredos.ftp_usuario || segredos.ftp_senha) && !configuracao.cifraDisponivel()) {
            problemas.push('A chave de criptografia das integrações não está configurada no servidor da API (TRAY_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech');
        }
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        const colunas = {
            ATIVO: ativo, PROCESSADO_POR: web ? 'WEB' : null, URL: url || null, SINCRONIZAR_PEDIDO: flags.sincronizar_pedidos, SINCRONIZAR_ORCAMENTO: flags.sincronizar_orcamentos,
            STATUS_PEDIDO: statusPedido.join(',') || null, STATUS_ORCAMENTO: statusOrcamento.join(',') || null, VERIFICAR_PEDIDOS_CANCELADOS: flags.verificar_cancelados,
            TIPO_RECEBIMENTO_ID: tipoPadrao || null, FORMA_PAGAMENTO_ID: formaPadrao || null, VENDEDOR_PADRAO_ID: codigos.vendedor_padrao_id || null, FILIAL_PADRAO_ID: codigos.filial_padrao_id || null,
            TIPO_PEDIDO_ID: codigos.tipo_pedido_id || null, SETOR_PEDIDO_ID: codigos.setor_pedido_id || null, FRETE_PEDIDO: fretePedido, SEPARAR_PRODUTOS_PEDIDO: flags.separar_produtos,
            INTEGRAR_ESTOQUE_PEDIDO: flags.estoque_ao_importar, STATUS_PEDIDO_ENVIADO_ID: codigos.status_enviado_id || null, PEDIDO_ENVIADO_AO_FATURAR: flags.enviado_ao_faturar,
            VINCULO_PRODUTO_SKU: vinculoSku, GERAR_COMPRA_PEDIDO_VENDA: flags.gerar_compra, FILIAL_PEDIDO_COMPRA: filialCompra, COMPRADOR_PEDIDO_COMPRA_ID: codigos.comprador_compra_id || null,
            INTEGRAR_ESTOQUE: flags.integrar_estoque, SINCRONIZAR_ESTOQUE: calculoEstoque, FORMULA_ESTOQUE: formulaEstoque || null, INTEGRAR_PRECO_PRODUTO: flags.integrar_preco,
            TABELA_PRECO_PRODUTO_ID: codigos.tabela_preco_produto_id || null, CONFERENCIA_NOTURNA: flags.conferencia_noturna, INTEGRAR_PRODUTO: flags.integrar_produto,
            INTEGRAR_DESCRICAO_PRODUTO: flags.integrar_descricao, INTEGRAR_FOTO_PRODUTO: flags.integrar_foto, FATOR_PESO_PRODUTO: fatorPeso,
            CARACTERISTICA_LARGURA_ID: codigos.caracteristica_largura_id || null, CARACTERISTICA_ALTURA_ID: codigos.caracteristica_altura_id || null,
            CARACTERISTICA_COMPRIMENTO_ID: codigos.caracteristica_comprimento_id || null, SERVIDOR_FTP: ftpServidor || null, TLS_SERVIDOR_FTP: flags.ftp_seguro, URL_IMAGENS_FTP: ftpUrl || null,
            // Com a web processando, a automação do desktop (serviço do Windows) é desligada: um derrubaria o acesso do outro
            ...(web ? { INTEGRACAO_AUTOMATICA: 'N' } : {}),
        };
        // O acesso e o FTP gravados pelo desktop não são tocados: os da web ficam cifrados em CREDENCIAIS_WEB
        await db_principal.transaction(async (t) => {
            let integracaoId = linhaAtual ? linhaAtual.ID : null;
            if (!linhaAtual) {
                await db_principal.query(`INSERT INTO ${P()}_principal.integracao_tray (EMPRESA_ID, ATIVO) VALUES (:empresa, 'N')`, { type: QueryTypes.INSERT, replacements: { empresa: Number(empresaId) }, transaction: t });
                const [nova] = await db_principal.query(`SELECT ID FROM ${P()}_principal.integracao_tray WHERE EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) }, transaction: t });
                integracaoId = nova.ID;
            }
            await db_principal.query(`UPDATE ${P()}_principal.integracao_tray SET ${Object.keys(colunas).map((c) => `${c} = :${c}`).join(', ')}, DATA_ALTERACAO_WEB = NOW() WHERE ID = :id`,
                { type: QueryTypes.UPDATE, replacements: { ...colunas, id: integracaoId }, transaction: t });
            // Lista do desktop: trocada inteira quando vem na tela
            if (setoresNovos) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_tray_setor_estoq WHERE INTEGRACAO_TRAY_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const setor of setoresNovos) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.integracao_tray_setor_estoq (INTEGRACAO_TRAY_ID, SETOR_ESTOQUE_ID) VALUES (:id, :setor)`, { replacements: { id: integracaoId, setor }, transaction: t });
                }
            }
        });
        if (Object.keys(segredos).length) await acesso.guardar({ empresaId: Number(empresaId) }, segredos);
        const depois = await paraTela(empresaId);
        await auditoria.registrar(req, {
            ...LOG, registroId: Number(empresaId), acao: linhaAtual ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linhaAtual ? paraLog(antes) : null, depois: paraLog(depois, ftpSenha ? (antes.possui_ftp_senha ? 'alterada' : 'configurada') : ''),
        });
        if (ativo === 'S') {
            await require('../parametro/integracoes').registrarAtivacao(req, Number(empresaId), 'tray')
                .catch((e) => console.error('Tray: falha ao registrar a ativação na loja de integrações:', e.message));
        }
        const aviso = perdeAcesso ? (web ? ' O endereço da loja mudou: autorize o acesso de novo.' : ' O MaestriaTech desktop precisa de um novo código de autorização da loja: o acesso dele venceu quando a web passou a processar.') : '';
        res.json({ message: `Integração Tray salva.${aviso}`, data: depois });
    } catch (erro) {
        if (erro instanceof configuracao.ErroConfiguracao) return res.status(409).json({ message: erro.message });
        console.error('Erro em tray.salvar:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar a integração Tray.' });
    }
};

/** Testa a conexão com o que está gravado e o que veio na tela (campos vazios usam os gravados). Só consultas. */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração Tray', 'testar');
    const b = req.body || {};
    const empresaId = b.empresa_id ?? b.empresa ?? req.query.empresa;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const gravada = (await configuracao.configuracao(empresaId)) || configuracao.montar({ EMPRESA_ID: empresaId, ATIVO: 'N' });
        const url = texto(b.url) || gravada.url;
        if (url && !/^https?:\/\//i.test(url)) return res.status(422).json({ message: 'Revise os campos: Endereço da loja inválido.', campos: ['Endereço da loja inválido'] });
        // O acesso é da loja gravada: outro endereço precisa ser gravado e autorizado antes
        if (gravada.urlBase && configuracao.urlBase(url) !== gravada.urlBase) return res.status(409).json({ message: 'O endereço da loja mudou: salve e autorize o acesso antes de testar.' });
        const informado = (campo, atual) => (b[campo] === undefined ? atual : texto(b[campo]));
        const conf = {
            ...gravada, url, urlBase: configuracao.urlBase(url),
            ftpServidor: informado('ftp_servidor', gravada.ftpServidor), ftpUsuario: texto(b.ftp_usuario) || gravada.ftpUsuario,
            ftpSenha: texto(b.ftp_senha) || gravada.ftpSenha, ftpUrlImagens: informado('ftp_url_imagens', gravada.ftpUrlImagens),
            ftpSeguro: b.ftp_seguro === undefined ? gravada.ftpSeguro : texto(b.ftp_seguro).toUpperCase() === 'S',
        };
        // A senha gravada só vai ao servidor de FTP gravado
        if (!texto(b.ftp_senha) && conf.ftpServidor !== gravada.ftpServidor) conf.ftpServidor = '';
        res.json(await testarConexao(conf));
    } catch (erro) {
        console.error('Erro em tray.testar:', erro.message);
        res.status(500).json({ message: 'Erro ao testar a integração Tray.' });
    }
};

/** Autoriza o acesso com o código gerado no painel da loja. */
module.exports.autorizar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'autorizar o acesso à Tray', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(empresaId);
        if (!conf || !conf.urlBase) return res.status(409).json({ message: 'Informe o endereço da loja e salve antes de autorizar.' });
        const antes = configuracao.situacaoAcesso(conf);
        await acesso.autorizar(conf, (req.body || {}).codigo);
        const NOMES = { valido: 'autorizado', vencido: 'vencido', sem_acesso: 'sem acesso' };
        await auditoria.registrar(req, { ...LOG, registroId: Number(empresaId), acao: 'A', descricao: `empresa ${empresaId}: acesso autorizado`, antes: { acesso: NOMES[antes] }, depois: { acesso: 'autorizado com um novo código' } });
        res.json({ message: 'Acesso à loja autorizado.', data: await paraTela(empresaId) });
    } catch (erro) {
        if (erro instanceof acesso.ErroAcesso) return res.status(erro.rede || erro.status >= 500 ? 502 : 409).json({ message: `${erro.message}.` });
        console.error('Erro em tray.autorizar:', erro.message);
        res.status(500).json({ message: 'Erro ao autorizar o acesso à Tray.' });
    }
};

/** Situações de pedido da loja, para as listas de escolha da tela. */
module.exports.situacoes = async function (req, res) {
    if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Tray', 'consultar');
    try {
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(req.params.id);
        if (!configuracao.acessoCompleto(conf)) return res.status(409).json({ message: 'Informe o endereço da loja e autorize o acesso para carregar as situações.' });
        res.json({ data: await situacoes(criarCliente(conf, { origem: 'situacoes' })) });
    } catch (erro) {
        if (erro instanceof ErroTray || erro instanceof acesso.ErroAcesso) return res.status(502).json({ message: `Não foi possível ler as situações da loja: ${erro.message}.` });
        console.error('Erro em tray.situacoes:', erro.message);
        res.status(500).json({ message: 'Erro ao ler as situações da loja.' });
    }
};

// ------------------------------------------------------------------------------------------- canais e formas de entrega

/*
 * Cadastros do desktop que a importação usa e que ficam no fornecedor (Fornecedores > Marketplaces e códigos da Tray da
 * transportadora). Regras e gravação: services/integracao/tray/ligacoes.js (o mesmo da ligação feita na lista de pedidos).
 * Valem para todas as empresas (como no desktop: as tabelas não têm empresa).
 */
module.exports.canais = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Tray', 'consultar');
        res.json({ canais: await ligacoes.listarCanais(), envios: await ligacoes.listarEnvios() });
    } catch (erro) {
        console.error('Erro em tray.canais:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar os canais de venda e os formas de entrega da Tray.' });
    }
};

/**
 * Grava as duas listas inteiras: { canais: [{ canal, fornecedor }], envios: [{ forma_envio, fornecedor }] }.
 * Lista ausente fica como está. Tudo numa transação; 422 com todos os problemas.
 */
module.exports.salvarCanais = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Tray', 'alterar');
    try {
        const { canais, envios, problemas } = ligacoes.validar(req.body || {});
        problemas.push(...await ligacoes.inexistentes([...(canais || []), ...(envios || [])].map((x) => x.fornecedor)));
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });
        const alteracoes = await ligacoes.salvarListas(req, { canais, envios });
        res.json({
            message: `Canais de venda e formas de entrega da Tray salvos (${alteracoes} alteração(ões)).`,
            canais: await ligacoes.listarCanais(), envios: await ligacoes.listarEnvios(), alteracoes,
        });
    } catch (erro) {
        console.error('Erro em tray.salvarCanais:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar os canais de venda e os formas de entrega da Tray.' });
    }
};

// ------------------------------------------------------------------------------------------- de-para de pagamento

module.exports.pagamentos = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Tray', 'consultar');
        const empresaId = req.params.id;
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(empresaId);
        const lista = await configuracao.deparaPagamentos(empresaId);
        let semDepara = [];
        try {
            semDepara = await db_principal.query(`SELECT p.FORMA_PAGAMENTO forma, COUNT(*) pedidos FROM ${P()}_principal.pedido_tray p
                WHERE p.EMPRESA_ID = :empresa AND IFNULL(p.FORMA_PAGAMENTO, '') <> ''
                  AND NOT EXISTS (SELECT 1 FROM ${P()}_principal.integracao_tray_pagamento d WHERE d.EMPRESA_ID = p.EMPRESA_ID AND d.FORMA = p.FORMA_PAGAMENTO)
                GROUP BY p.FORMA_PAGAMENTO ORDER BY pedidos DESC LIMIT 50`, { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) } });
        } catch (e) { semDepara = []; }
        res.json({
            empresa_id: Number(empresaId),
            tipo_recebimento_padrao_id: conf ? conf.tipoRecebimentoPadrao : null,
            data: lista,
            formas_sem_depara: semDepara.map((x) => ({ forma: x.forma, pedidos: Number(x.pedidos) })),
        });
    } catch (erro) {
        console.error('Erro em tray.pagamentos:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar o de-para de pagamentos da Tray.' });
    }
};

module.exports.salvarPagamentos = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Tray', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const entrada = Array.isArray(b.formas) ? b.formas : null;
        const problemas = [];
        if (!entrada) problemas.push('Envie a lista de formas de pagamento (formas: [...])');
        const itens = (entrada || []).map((m, i) => ({
            linha: i + 1, forma: texto(m && m.forma), descricao: texto(m && m.descricao).slice(0, 100) || null,
            tipo_recebimento_id: inteiroOuNulo(m && m.tipo_recebimento_id), forma_pagamento_id: inteiroOuNulo(m && m.forma_pagamento_id),
        }));
        const vistos = new Map();
        for (const it of itens) {
            const nome = it.forma || `Linha ${it.linha}`;
            if (!it.forma) problemas.push(`Linha ${it.linha}: informe a forma de pagamento da loja`);
            else if (it.forma.length > 100) problemas.push(`Linha ${it.linha}: a forma de pagamento aceita no máximo 100 caracteres`);
            const chave = it.forma.toLowerCase();
            if (it.forma && vistos.has(chave)) problemas.push(`${nome}: forma repetida (linhas ${vistos.get(chave)} e ${it.linha})`);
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
            if (it.tipo_recebimento_id > 0 && !ok.tipos.has(it.tipo_recebimento_id)) problemas.push(`${it.forma || `Linha ${it.linha}`}: tipo de recebimento ${it.tipo_recebimento_id} não existe ou está inativo`);
            if (it.forma_pagamento_id > 0 && !ok.formas.has(it.forma_pagamento_id)) problemas.push(`${it.forma || `Linha ${it.linha}`}: forma de pagamento ${it.forma_pagamento_id} não existe ou está inativa`);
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
                    await db_principal.query(`UPDATE ${P()}_principal.integracao_tray_pagamento SET FORMA = :forma, DESCRICAO = :descricao,
                        TIPO_RECEBIMENTO_ID = :tipo, FORMA_PAGAMENTO_ID = :formaSax, USUARIO_ID = :usuario, DATA_ALTERACAO = NOW() WHERE ID = :id`, {
                        type: QueryTypes.UPDATE, transaction: t,
                        replacements: { forma: it.forma, descricao: it.descricao, tipo: it.tipo_recebimento_id, formaSax: it.forma_pagamento_id || null, usuario, id: atual.id },
                    });
                    logs.push({ registroId: atual.id, acao: 'A', antes: velho, depois: novo, descricao: it.forma });
                } else {
                    const [id] = await db_principal.query(`INSERT INTO ${P()}_principal.integracao_tray_pagamento
                        (EMPRESA_ID, FORMA, DESCRICAO, TIPO_RECEBIMENTO_ID, FORMA_PAGAMENTO_ID, USUARIO_ID, DATA_ALTERACAO)
                        VALUES (:empresa, :forma, :descricao, :tipo, :formaSax, :usuario, NOW())`, {
                        type: QueryTypes.INSERT, transaction: t,
                        replacements: { empresa: Number(empresaId), forma: it.forma, descricao: it.descricao, tipo: it.tipo_recebimento_id, formaSax: it.forma_pagamento_id || null, usuario },
                    });
                    logs.push({ registroId: id, acao: 'I', antes: null, depois: novo, descricao: it.forma });
                }
            }
            for (const restante of porForma.values()) {
                await db_principal.query(`DELETE FROM ${P()}_principal.integracao_tray_pagamento WHERE ID = :id`, { type: QueryTypes.DELETE, transaction: t, replacements: { id: restante.id } });
                logs.push({
                    registroId: restante.id, acao: 'E', descricao: restante.forma, depois: null,
                    antes: { forma: restante.forma, descricao: restante.descricao, tipo_recebimento_id: restante.tipo_recebimento_id, forma_pagamento_id: restante.forma_pagamento_id },
                });
            }
            if (tipoPadrao !== undefined && linhaConf && (Number(linhaConf.TIPO_RECEBIMENTO_ID) || null) !== (tipoPadrao || null)) {
                await db_principal.query(`UPDATE ${P()}_principal.integracao_tray SET TIPO_RECEBIMENTO_ID = :tipo, DATA_ALTERACAO_WEB = NOW() WHERE ID = :id`,
                    { type: QueryTypes.UPDATE, transaction: t, replacements: { tipo: tipoPadrao || null, id: linhaConf.ID } });
                logs.push({
                    log: LOG, registroId: Number(empresaId), acao: 'A', descricao: `empresa ${empresaId}`,
                    antes: { tipo_recebimento_padrao_id: Number(linhaConf.TIPO_RECEBIMENTO_ID) || null }, depois: { tipo_recebimento_padrao_id: tipoPadrao || null },
                });
            }
        });
        for (const l of logs) {
            const { log = LOG_PAGAMENTO, ...resto } = l;
            await auditoria.registrar(req, { ...log, ...resto, descricao: log === LOG ? resto.descricao : `empresa ${empresaId}: ${resto.descricao}` });
        }
        const lista = await configuracao.deparaPagamentos(empresaId);
        res.json({ message: `De-para de pagamentos salvo (${lista.length} forma(s)).`, data: lista, alteracoes: logs.length });
    } catch (erro) {
        console.error('Erro em tray.salvarPagamentos:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar o de-para de pagamentos da Tray.' });
    }
};

module.exports.PERMISSOES = PERMISSOES;
module.exports.temPermissao = temPermissao;
module.exports.empresaExiste = empresaExiste;
