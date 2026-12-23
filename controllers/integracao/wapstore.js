const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/wapstore/configuracao');
const acesso = require('../../services/integracao/wapstore/acesso');
const ligacoes = require('../../services/integracao/wapstore/ligacoes');
const { criarCliente, chamadaPermitida, ErroWapstore } = require('../../services/integracao/wapstore/cliente_http');
const { testarConexao, situacoes } = require('../../services/integracao/wapstore/conexao');
const cronWapstore = require('../../services/integracao/wapstore/cron');

/*
 * Integração Wapstore — configuração por empresa e ligações do que vem da loja com o SAX. Levantamento e decisões:
 * docs/integracao_wapstore/.
 *
 *   GET  /integracao/wapstore/empresa/:id              configuração (nenhum segredo volta)                 1014.01 / 315.01
 *   PUT  /integracao/wapstore/empresa/:id              grava (chaves vazias mantêm as atuais)              1014.03 / 315.03
 *   GET  /integracao/wapstore/empresa/:id/ligacoes     canais, transportadoras, vendedores, cupons, pagamentos   1014.01 / 315.01
 *   PUT  /integracao/wapstore/empresa/:id/ligacoes     troca as listas enviadas                            1014.03 / 315.03
 *   GET  /integracao/wapstore/empresa/:id/situacoes    situações de pedido da loja                         1014.01 / 315.01
 *   GET  /integracao/wapstore/empresa/:id/categorias   categorias da loja (Mais ações > Wapstore)          1014.01 / 315.01
 *   GET  /integracao/wapstore/empresa/:id/codigos      conferência do código usado no estoque              1014.01 / 315.01
 *   POST /integracao/wapstore/testar                   testa com o gravado + o digitado (só consultas)     1014.06 / 315.03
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
    tabela: 'integracao_wapstore', entidade: 'Integração Wapstore',
    rotulos: {
        ativo: 'Integração ativa', processado_por: 'Processada por', url: 'Endereço da API da loja', api_key: 'Chave da API', secret_key: 'Chave secreta', formato_acesso: 'Envio das chaves',
        sincronizar_pedidos: 'Importar pedidos', pedido_fila: 'Ler os pedidos pela fila da loja', limite_pedidos: 'Limite de pedidos por leitura', quantidade_cancelados: 'Cancelados conferidos por leitura',
        status_orcamento_id: 'Situação que entra como orçamento', status_pedido_id: 'Situação que entra como pedido', status_cancelado_id: 'Situação de pedido cancelado', status_final_id: 'Situação final do pedido',
        consultar_final: 'Acompanhar a situação final', status_sax_id: 'Status do pedido no MaestriaTech', tipo_recebimento_padrao_id: 'Tipo de recebimento padrão', forma_pagamento_padrao_id: 'Forma de pagamento padrão',
        utilizar_vendedor_padrao: 'Usar o vendedor padrão quando faltar a ligação', vendedor_padrao_id: 'Vendedor padrão', pedido_sem_filial: 'Importar o pedido sem empresa', setor_pedido_id: 'Setor de estoque dos pedidos',
        tabela_preco_pedido_id: 'Tabela de preços dos pedidos', frete_cif: 'Frete por conta da empresa (CIF)', frete_zerado: 'Importar sem o valor do frete', separar_produtos: 'Marcar os produtos como separados',
        ipi_incluso: 'Preço da loja já tem o IPI', estoque_ao_importar: 'Enviar o estoque dos produtos ao importar',
        integrar_estoque: 'Enviar o estoque', calculo_estoque: 'Cálculo do estoque', formula_estoque: 'Fórmula do estoque', codigo_estoque: 'Código do produto no estoque', setores_estoque: 'Setores de estoque',
        integrar_preco: 'Enviar os preços', integrar_preco_grade: 'Enviar o preço das grades', integrar_preco_kit: 'Enviar o preço dos kits', tabela_preco_id: 'Tabela de preços enviada', tabela_especial_id: 'Tabela do preço promocional',
        conferencia_noturna: 'Conferência noturna de estoque e preço',
        integrar_produto: 'Enviar o cadastro dos produtos', integrar_grade: 'Enviar as grades', integrar_kit: 'Enviar os kits', alterar_produto: 'Alterar os que já estão na loja', integrar_foto: 'Enviar as fotos',
        formato_produto: 'Identificação do produto na loja', descricao_produto: 'Descrição enviada', fator_peso: 'Fator do peso', caracteristica_tamanho_id: 'Característica das variações',
        caracteristica_largura_id: 'Característica da largura', caracteristica_altura_id: 'Característica da altura', caracteristica_comprimento_id: 'Característica do comprimento',
        integrar_nota: 'Enviar a nota fiscal', enviado_ao_faturar: 'Marcar como enviado ao faturar', integrar_reversa: 'Enviar a postagem reversa',
        ...ligacoes.ROTULOS,
    },
};
// campo da tela → coluna. Sim/não com o mesmo sentido nos dois lados
const FLAGS = {
    pedido_fila: 'INTEGRAR_PEDIDO_FILA', consultar_final: 'CONSULTAR_STATUS_PEDIDOS', utilizar_vendedor_padrao: 'UTILIZAR_VENDEDOR_PADRAO', pedido_sem_filial: 'INTEGRAR_PEDIDO_SEM_FILIAL', frete_cif: 'FRETE_CIF',
    frete_zerado: 'FRETE_ZERADO', separar_produtos: 'SEPARAR_PRODUTOS_PEDIDO', ipi_incluso: 'VERIFICAR_IPI_IMPORTAR_PEDIDO', estoque_ao_importar: 'INTEGRA_ESTOQUE_IMPORTAR_PEDIDO', integrar_estoque: 'INTEGRAR_ESTOQUE',
    integrar_preco: 'INTEGRAR_PRECO_PRODUTO', integrar_preco_grade: 'INTEGRAR_PRECO_GRADE', integrar_preco_kit: 'INTEGRAR_PRECO_PADRONIZADO', conferencia_noturna: 'CONFERENCIA_NOTURNA', integrar_produto: 'INTEGRAR_PRODUTO',
    integrar_grade: 'INTEGRAR_GRADE', integrar_kit: 'INTEGRAR_PADRONIZADO', alterar_produto: 'ALTERAR_PRODUTO', integrar_foto: 'INTEGRAR_FOTO_PRODUTO', integrar_nota: 'INTEGRAR_NOTA_FISCAL',
    enviado_ao_faturar: 'PEDIDO_ENVIADO_AO_FATURAR', integrar_reversa: 'INTEGRAR_POSTAGEM_REVERSA',
};
// campo → [coluna, rótulo, banco e tabela conferidos (null = código da loja), coluna do código]
const CODIGOS = {
    status_orcamento_id: ['STATUS_ORCAMENTO_ID', 'Situação de orçamento'], status_pedido_id: ['STATUS_PEDIDO_ID', 'Situação de pedido'], status_cancelado_id: ['STATUS_PEDIDO_CANCELADO_ID', 'Situação de cancelado'],
    status_final_id: ['STATUS_PEDIDO_FINAL_ID', 'Situação final'], status_sax_id: ['STATUS_PEDIDO_PADRAO_ID', 'Status do pedido no MaestriaTech', 'publico.cad_status'],
    tipo_recebimento_padrao_id: ['TIPO_RECEBIMENTO_ID', 'Tipo de recebimento padrão', 'financeiro.tip_rece'], forma_pagamento_padrao_id: ['FORMA_PAGAMENTO_ID', 'Forma de pagamento padrão', 'publico.cad_fpgt'],
    vendedor_padrao_id: ['VENDEDOR_PADRAO_ID', 'Vendedor padrão', 'publico.cad_vend'], setor_pedido_id: ['SETOR_ESTOQUE_PEDIDO_PADRAO_ID', 'Setor de estoque dos pedidos', 'principal.setores'],
    tabela_preco_pedido_id: ['TABELA_PRECO_PEDIDO_ID', 'Tabela de preços dos pedidos', 'publico.tab_precos'], tabela_preco_id: ['TABELA_PRECO_ID', 'Tabela de preços enviada', 'publico.tab_precos'],
    tabela_especial_id: ['TABELA_PRECO_ESPECIAL_ID', 'Tabela do preço promocional', 'publico.tab_precos'], caracteristica_tamanho_id: ['CARACTERISTICA_TAMANHO_ID', 'Característica das variações', 'publico.carac_grade'],
    caracteristica_largura_id: ['CARACTERISTICA_LARGURA_ID', 'Característica da largura', 'publico.caracteristicas'], caracteristica_altura_id: ['CARACTERISTICA_ALTURA_ID', 'Característica da altura', 'publico.caracteristicas'],
    caracteristica_comprimento_id: ['CARACTERISTICA_COMPRIMENTO_ID', 'Característica do comprimento', 'publico.caracteristicas'],
};
// campo → [coluna, rótulo, valores]
const OPCOES = {
    sincronizar_pedidos: ['SINCRONIZAR_PEDIDO', 'Importar pedidos', configuracao.SINCRONIZACOES], formato_acesso: ['FORMATO_AUTHORIZATION_TOKEN', 'Envio das chaves', configuracao.FORMATOS_ACESSO],
    calculo_estoque: ['SINCRONIZAR_ESTOQUE', 'Cálculo do estoque', configuracao.CALCULOS_ESTOQUE], codigo_estoque: ['CODIGO_PRODUTO_ESTOQUE', 'Código do produto no estoque', configuracao.CODIGOS_ESTOQUE],
    formato_produto: ['FORMATO_PRODUTO', 'Identificação do produto na loja', configuracao.FORMATOS_PRODUTO], descricao_produto: ['DESCRICAO_PRODUTO', 'Descrição enviada', configuracao.DESCRICOES],
};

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
        rotina_agendada: cronWapstore.ligado(),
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
        pedidos_pendentes: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_wapstore WHERE EMPRESA_ID = :empresa AND SITUACAO IN ('P', 'E')`),
        pedidos_com_pendencia: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pedido_wapstore WHERE EMPRESA_ID = :empresa AND IFNULL(PENDENCIA, '') <> ''`),
        fila: await um(`SELECT COUNT(*) qtd FROM ${P()}_principal.pendencias_integracao WHERE API = 'WAPSTORE' AND EMPRESA_ID = :empresa`),
        chamadas_com_erro_24h: await um(`SELECT COUNT(*) qtd FROM ${P()}_xlog.log_wapstore WHERE EMPRESA_ID = :empresa AND (STATUS = 0 OR STATUS >= 400) AND DATA >= DATE_SUB(NOW(), INTERVAL 1 DAY)`),
    };
}

async function nomeDoVendedor(codigo) {
    if (!(Number(codigo) > 0)) return '';
    const [l] = await db_principal.query(`SELECT TRIM(COALESCE(NULLIF(TRIM(NOME), ''), APELIDO)) nome FROM ${P()}_publico.cad_vend WHERE CODIGO = :c`, { type: QueryTypes.SELECT, replacements: { c: Number(codigo) } }).catch(() => []);
    return (l && l.nome) || '';
}

/** Configuração para a tela (sem segredos), também quando a empresa ainda não tem linha. */
async function paraTela(empresaId) {
    const l = await configuracao.linha(empresaId);
    const conf = configuracao.montar(l || { EMPRESA_ID: empresaId, ATIVO: 'N' });
    return {
        configurado: !!l, ...configuracao.paraTela(conf, l), ambiente: ambiente(conf),
        setores_estoque: l ? (await configuracao.setoresEstoque(conf.id)).map((x) => ({ setor: Number(x.setor), nome: x.nome || '' })) : [],
    };
}

/** Versão para o log de auditoria: as chaves só como "configurada"/"alterada". */
function paraLog(t, chaves = {}) {
    if (!t || !t.configurado) return null;
    const r = {};
    for (const campo of Object.keys(LOG.rotulos)) if (t[campo] !== undefined) r[campo] = t[campo];
    r.api_key = chaves.api_key || (t.possui_api_key ? 'configurada' : '');
    r.secret_key = chaves.secret_key || (t.possui_secret_key ? 'configurada' : '');
    r.setores_estoque = (t.setores_estoque || []).map((x) => x.setor).join(', ');
    return r;
}

/** Existe o registro (e, onde há a coluna, está ativo ou já era o gravado)? */
async function existe(origem, codigo) {
    const [banco, tabela] = origem.split('.');
    const [x] = await db_principal.query(`SELECT 1 x FROM ${P()}_${banco}.${tabela} WHERE CODIGO = :c`, { type: QueryTypes.SELECT, replacements: { c: codigo } });
    return !!x;
}

const inteiroOuNulo = (v) => (v === null || v === undefined || texto(v) === '' || texto(v) === '0' ? null : (/^\d{1,10}$/.test(texto(v)) && Number(v) <= 2147483647 ? Number(texto(v)) : NaN));
const CHAVE_INVALIDA = /[\s\u0000-\u001f]/;

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Wapstore', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const dados = await paraTela(req.params.id);
        res.json({ ...dados, vendedor_padrao_nome: await nomeDoVendedor(dados.vendedor_padrao_id), contagens: await contagens(req.params.id) });
    } catch (erro) {
        console.error('Erro em wapstore.obter:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar a integração Wapstore.' });
    }
};

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Wapstore', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const antes = await paraTela(empresaId);
        const valor = (campo) => (b[campo] !== undefined ? b[campo] : antes[campo]);
        const problemas = [];
        const v = {};

        v.ativo = texto(valor('ativo')).toUpperCase() === 'S' ? 'S' : 'N';
        const web = texto(valor('processado_por')).toUpperCase() === 'WEB';
        const url = texto(valor('url'));
        if (url && (!/^https?:\/\/[^\s/]+/i.test(url) || url.length > 255)) problemas.push('Endereço da API da loja inválido (comece com https:// e use até 255 caracteres)');
        const chaves = { api_key: texto(b.api_key), secret_key: texto(b.secret_key) };
        for (const [k, rotulo] of [['api_key', 'Chave da API'], ['secret_key', 'Chave secreta']]) {
            if (chaves[k].length > 255 || CHAVE_INVALIDA.test(chaves[k])) problemas.push(`${rotulo} inválida (até 255 caracteres, sem espaços)`);
        }
        for (const campo of Object.keys(FLAGS)) v[campo] = texto(valor(campo)).toUpperCase() === 'S' ? 'S' : 'N';
        for (const [campo, [, rotulo, lista]] of Object.entries(OPCOES)) {
            v[campo] = texto(valor(campo)).toUpperCase();
            if (!lista.includes(v[campo])) problemas.push(`${rotulo}: valor inválido (${lista.join(', ')})`);
        }
        for (const [campo, [, rotulo, origem]] of Object.entries(CODIGOS)) {
            v[campo] = inteiroOuNulo(valor(campo));
            if (Number.isNaN(v[campo])) { problemas.push(`${rotulo}: código inválido`); v[campo] = null; } else if (origem && v[campo] && v[campo] !== antes[campo] && !(await existe(origem, v[campo]))) problemas.push(`${rotulo}: ${v[campo]} não existe`);
        }
        const situacoesUsadas = [['status_pedido_id', 'pedido'], ['status_orcamento_id', 'orçamento'], ['status_cancelado_id', 'cancelado']].filter(([c]) => v[c]);
        situacoesUsadas.forEach(([c, nome], k) => {
            const outra = situacoesUsadas.slice(0, k).find(([x]) => v[x] === v[c]);
            if (outra) problemas.push(`A mesma situação da loja foi escolhida para ${outra[1]} e ${nome}`);
        });
        const limite = inteiroOuNulo(valor('limite_pedidos'));
        if (Number.isNaN(limite) || limite > 999) problemas.push('Limite de pedidos por leitura: de 1 a 999, ou vazio para ler todos');
        const cancelados = inteiroOuNulo(valor('quantidade_cancelados')) || 100;
        if (Number.isNaN(Number(cancelados)) || cancelados > 100) problemas.push('Cancelados conferidos por leitura: de 1 a 100');
        const fatorPeso = Number(texto(valor('fator_peso')).replace(',', '.')) || 0;
        if (!(fatorPeso > 0 && fatorPeso < 10000000)) problemas.push('Fator do peso inválido (maior que zero)');
        const formula = texto(valor('formula_estoque'));
        if (formula.length > 200) problemas.push('Fórmula do estoque aceita no máximo 200 caracteres');
        if (v.calculo_estoque === 'ESTOQUE_CUSTOMIZADO' && !/fun[A-Za-z]+/.test(formula)) problemas.push('Com o estoque customizado, informe a fórmula (ex.: funEstoqueAtual - funProdVenda)');

        const linhaAtual = await configuracao.linha(empresaId);
        const confAtual = configuracao.montar(linhaAtual);
        const temChave = (k, atual) => !!chaves[k] || !!atual;
        const chaveApi = temChave('api_key', confAtual && confAtual.acesso.apiKey);
        const chaveSecreta = temChave('secret_key', confAtual && confAtual.acesso.secretKey);
        // As chaves gravadas são da loja gravada: outro endereço pede as chaves dele
        const outraLoja = !!confAtual && !!confAtual.urlBase && configuracao.urlBase(url) !== confAtual.urlBase;
        if (outraLoja && (chaveApi || chaveSecreta) && !(chaves.api_key && chaves.secret_key)) problemas.push('O endereço da loja mudou: informe a chave da API e a chave secreta da loja nova');
        if (v.ativo === 'S' && !url) problemas.push('Para ligar, informe o endereço da API da loja');
        if (v.ativo === 'S' && web) {
            if (!chaveApi || !chaveSecreta) problemas.push('Para ligar, informe a chave da API e a chave secreta da loja');
            if (v.sincronizar_pedidos !== 'DESATIVADA') {
                if (!v.status_pedido_id && !v.status_orcamento_id) problemas.push('Escolha a situação da loja que entra como pedido ou como orçamento');
                if (!v.vendedor_padrao_id) problemas.push('Para importar os pedidos, escolha o vendedor padrão');
                if (!v.tipo_recebimento_padrao_id) problemas.push('Para importar os pedidos, escolha o tipo de recebimento padrão');
            }
            if (v.consultar_final === 'S' && !v.status_final_id) problemas.push('Para acompanhar a situação final, escolha qual é ela');
            if (v.integrar_preco === 'S' && !v.tabela_preco_id) problemas.push('Para enviar os preços, escolha a tabela de preços');
        }
        let setoresNovos;
        if (b.setores_estoque !== undefined) {
            setoresNovos = Array.isArray(b.setores_estoque) ? [...new Set(b.setores_estoque.map((x) => Number(x && x.setor !== undefined ? x.setor : x)))] : null;
            if (!setoresNovos || setoresNovos.some((x) => !(x > 0))) { problemas.push('Setores de estoque inválidos'); setoresNovos = []; }
            for (const s of setoresNovos) if (!await existe('principal.setores', s)) problemas.push(`Setor de estoque ${s} não existe`);
        }
        const digitadas = Object.fromEntries(Object.entries(chaves).filter(([, x]) => x));
        if (Object.keys(digitadas).length && !configuracao.cifraDisponivel()) {
            problemas.push('A chave de criptografia das integrações não está configurada no servidor da API (WAPSTORE_CHAVE_CRIPTOGRAFIA). Fale com o suporte da MaestriaTech');
        }
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        const colunas = {
            ATIVO: v.ativo, PROCESSADO_POR: web ? 'WEB' : null, URL: url || '', LIMITE_PEDIDOS: limite, QUANTIDADE_PEDIDOS_CANCELADOS: cancelados, FORMULA_ESTOQUE: formula || null, FATOR_PESO_PRODUTO: fatorPeso,
            ...Object.fromEntries(Object.entries(FLAGS).map(([c, col]) => [col, v[c]])), ...Object.fromEntries(Object.entries(CODIGOS).map(([c, [col]]) => [col, v[c]])),
            ...Object.fromEntries(Object.entries(OPCOES).map(([c, [col]]) => [col, v[c]])),
            // Com a web processando, a automação do desktop é desligada: os dois leriam a mesma fila de pedidos
            ...(web ? { INTEGRACAO_AUTOMATICA_ATIVA: 'N' } : {}),
        };
        const T = `${P()}_principal.integracao_wapstore`;
        await db_principal.transaction(async (t) => {
            let integracaoId = linhaAtual ? linhaAtual.ID : null;
            if (!linhaAtual) {
                await db_principal.query(`INSERT INTO ${T} (EMPRESA_ID, ATIVO) VALUES (:empresa, 'N')`, { type: QueryTypes.INSERT, replacements: { empresa: Number(empresaId) }, transaction: t });
                const [nova] = await db_principal.query(`SELECT ID FROM ${T} WHERE EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, { type: QueryTypes.SELECT, replacements: { empresa: Number(empresaId) }, transaction: t });
                integracaoId = nova.ID;
            }
            await db_principal.query(`UPDATE ${T} SET ${Object.keys(colunas).map((c) => `${c} = :${c}`).join(', ')}, DATA_ALTERACAO_WEB = NOW(), ${configuracao.MANTER_VALIDADE} WHERE ID = :id`,
                { type: QueryTypes.UPDATE, replacements: { ...colunas, id: integracaoId }, transaction: t });
            // Lista do desktop: trocada inteira quando vem na tela
            if (setoresNovos) {
                await db_principal.query(`DELETE FROM ${T}_setor_estoq WHERE INTEGRACAO_WAPSTORE_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const setor of setoresNovos) await db_principal.query(`INSERT INTO ${T}_setor_estoq (INTEGRACAO_WAPSTORE_ID, SETOR_ESTOQUE_ID) VALUES (:id, :setor)`, { replacements: { id: integracaoId, setor }, transaction: t });
            }
        });
        // As chaves do desktop não são tocadas: as da web ficam cifradas em CREDENCIAIS_WEB
        if (Object.keys(digitadas).length) await acesso.guardarChaves(await configuracao.configuracao(empresaId), digitadas);
        const depois = await paraTela(empresaId);
        const marcada = Object.fromEntries(Object.keys(digitadas).map((k) => [k, antes[`possui_${k}`] ? 'alterada' : 'configurada']));
        await auditoria.registrar(req, {
            ...LOG, registroId: Number(empresaId), acao: linhaAtual ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linhaAtual ? paraLog(antes) : null, depois: paraLog(depois, marcada),
        });
        if (v.ativo === 'S') {
            await require('../parametro/integracoes').registrarAtivacao(req, Number(empresaId), 'wapstore')
                .catch((e) => console.error('Wapstore: falha ao registrar a ativação na loja de integrações:', e.message));
        }
        res.json({ message: 'Integração Wapstore salva.', data: depois });
    } catch (erro) {
        if (erro instanceof configuracao.ErroConfiguracao || erro instanceof acesso.ErroAcesso) return res.status(409).json({ message: erro.message });
        console.error('Erro em wapstore.salvar:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar a integração Wapstore.' });
    }
};

/** Testa a conexão com o que está gravado e o que veio na tela (campos vazios usam os gravados). Só consultas. */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração Wapstore', 'testar');
    const b = req.body || {};
    const empresaId = b.empresa_id ?? b.empresa ?? req.query.empresa;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const gravada = (await configuracao.configuracao(empresaId)) || configuracao.montar({ EMPRESA_ID: empresaId, ATIVO: 'N' });
        const url = texto(b.url) || gravada.url;
        if (url && !/^https?:\/\//i.test(url)) return res.status(422).json({ message: 'Revise os campos: Endereço da API da loja inválido.', campos: ['Endereço da API da loja inválido'] });
        const chaves = { apiKey: texto(b.api_key), secretKey: texto(b.secret_key) };
        const digitadas = !!(chaves.apiKey || chaves.secretKey);
        const outraLoja = configuracao.urlBase(url) !== gravada.urlBase;
        // As chaves gravadas só vão ao endereço gravado
        if (outraLoja && gravada.acesso.apiKey && !(chaves.apiKey && chaves.secretKey)) return res.status(409).json({ message: 'O endereço da loja mudou: informe também a chave da API e a chave secreta para testar.' });
        const conf = { ...gravada, url, urlBase: configuracao.urlBase(url), formatoAcesso: configuracao.FORMATOS_ACESSO.includes(texto(b.formato_acesso).toUpperCase()) ? texto(b.formato_acesso).toUpperCase() : gravada.formatoAcesso };
        if (digitadas || outraLoja || conf.formatoAcesso !== gravada.formatoAcesso) {
            // Com o que foi digitado o acesso não é gravado: processadoPor DESKTOP só pede o token e usa em memória
            conf.erroCredenciais = null;
            conf.processadoPor = 'DESKTOP';
            conf.acesso = { apiKey: chaves.apiKey || gravada.acesso.apiKey, secretKey: chaves.secretKey || gravada.acesso.secretKey, token: '', tokenAte: 0, tokenDesktop: '', tokenDesktopAte: 0, recusadoEm: 0 };
        }
        res.json(await testarConexao(conf));
    } catch (erro) {
        console.error('Erro em wapstore.testar:', erro.message);
        res.status(500).json({ message: 'Erro ao testar a integração Wapstore.' });
    }
};

/** Leitura simples na loja (situações, categorias), com os erros de acesso em 502. */
async function lerNaLoja(req, res, { origem, ler, oque }) {
    if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Wapstore', 'consultar');
    try {
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(req.params.id);
        if (!conf || !conf.urlBase || configuracao.situacaoAcesso(conf) === 'sem_acesso') return res.status(409).json({ message: `Grave o endereço e as chaves da loja para carregar ${oque}.` });
        res.json(await ler(criarCliente(conf, { origem, insistir: true })));
    } catch (erro) {
        if (erro instanceof ErroWapstore || erro instanceof acesso.ErroAcesso) return res.status(502).json({ message: `Não foi possível ler ${oque} da loja: ${erro.message}.` });
        console.error(`Erro em wapstore.${origem}:`, erro.message);
        res.status(500).json({ message: `Erro ao ler ${oque} da loja.` });
    }
}

module.exports.situacoes = (req, res) => lerNaLoja(req, res, { origem: 'situacoes', oque: 'as situações', ler: async (http) => ({ data: await situacoes(http) }) });

/** Categorias da loja em lista, com o caminho completo ("Pai > Filha"). */
function listaDeCategorias(itens) {
    const mapa = new Map();
    for (const c of itens) {
        const id = Number(c && c.id) || 0;
        if (id && !mapa.has(id)) mapa.set(id, { id, nome: texto(c.nome || c.titulo || c.descricao) || `Categoria ${id}`, pai: Number(c.idCategoriaPai) || 0, ativa: c.ativo === false ? 'N' : 'S' });
    }
    const caminho = (c, vistos = new Set()) => {
        const pai = mapa.get(c.pai);
        if (!pai || vistos.has(c.id) || pai.id === c.id) return c.nome;
        vistos.add(c.id);
        return `${caminho(pai, vistos)} > ${c.nome}`;
    };
    return [...mapa.values()].map((c) => ({ id: c.id, nome: c.nome, caminho: caminho(c), ativa: c.ativa })).sort((a, b) => a.caminho.localeCompare(b.caminho, 'pt-BR'));
}
module.exports.categorias = (req, res) => lerNaLoja(req, res, {
    origem: 'categorias', oque: 'as categorias', ler: async (http) => {
        const r = await http.listarPaginas('categories', {}, 'categorias', { maxPaginas: 30, porPagina: 100 });
        return { data: listaDeCategorias(r.itens), incompleta: !!r.erro };
    },
});

/** Decisão 11: quantos produtos marcados usam no estoque um código diferente do cadastro da loja. */
module.exports.codigos = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Wapstore', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = (await configuracao.configuracao(req.params.id)) || configuracao.montar({ EMPRESA_ID: req.params.id, ATIVO: 'N' });
        const campo = texto(req.query.codigo_estoque).toUpperCase();
        const formato = texto(req.query.formato_produto).toUpperCase();
        if (configuracao.CODIGOS_ESTOQUE.includes(campo)) conf.codigoEstoque = campo;
        if (configuracao.FORMATOS_PRODUTO.includes(formato)) conf.formatoProduto = formato;
        res.json(await require('../../services/integracao/wapstore/itens').conferirCodigos(conf));
    } catch (erro) {
        console.error('Erro em wapstore.codigos:', erro.message);
        res.status(500).json({ message: 'Erro ao conferir os códigos dos produtos.' });
    }
};

// ------------------------------------------------------------------------------------------- ligações

module.exports.ligacoes = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Wapstore', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(req.params.id);
        res.json({ empresa_id: Number(req.params.id), configurado: !!conf, ...(await ligacoes.listar(conf)) });
    } catch (erro) {
        console.error('Erro em wapstore.ligacoes:', erro.message);
        res.status(500).json({ message: 'Erro ao consultar as ligações da Wapstore.' });
    }
};

/** Troca as listas enviadas (as que não vierem ficam). Cupons e formas de pagamento são da empresa; as outras valem para todas. */
module.exports.salvarLigacoes = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Wapstore', 'alterar');
    try {
        const empresaId = req.params.id;
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const { listas, problemas } = ligacoes.validar(req.body || {});
        if (!Object.keys(listas).length && !problemas.length) problemas.push('Envie ao menos uma lista (canais, transportadoras, vendedores, cupons ou pagamentos)');
        const conf = await configuracao.configuracao(empresaId);
        if (!conf && (listas.cupons || listas.pagamentos)) problemas.push('Grave a configuração da integração antes de ligar cupons e formas de pagamento');
        if (!problemas.length) problemas.push(...await ligacoes.inexistentes(listas));
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });
        const { antes, depois } = await ligacoes.salvarListas(conf, listas);
        await auditoria.registrar(req, { ...LOG, registroId: Number(empresaId), acao: 'A', descricao: `empresa ${empresaId}: ligações da loja`, antes, depois });
        res.json({ message: 'Ligações da Wapstore salvas.', ...(await ligacoes.listar(conf)) });
    } catch (erro) {
        console.error('Erro em wapstore.salvarLigacoes:', erro.message);
        res.status(500).json({ message: 'Erro ao salvar as ligações da Wapstore.' });
    }
};

module.exports.PERMISSOES = PERMISSOES;
module.exports.temPermissao = temPermissao;
module.exports.empresaExiste = empresaExiste;
module.exports.listaDeCategorias = listaDeCategorias;
