const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const configuracao = require('../../services/integracao/mercos/configuracao');
const vinculos = require('../../services/integracao/mercos/vinculos');
const colaboradorMercos = require('../../services/integracao/mercos/colaborador');
const { criarCliente } = require('../../services/integracao/mercos/cliente');
const tabelas = require('../../services/integracao/mercos/tabelas');

/*
 * Integração Mercos — parâmetros por empresa (tela do desktop TFrmParametroMercos) e vínculos dos cadastros com a Mercos
 * (Mais ações > Mercos de Clientes, Fornecedores, Formas de pagamento, Tipos de recebimento, Status, Tipos de pedido e
 * Produtos). Levantamento e decisões: docs/integracao_mercos/.
 *
 *   GET  /mercos/empresas                       empresas liberadas, com a situação da integração          1014.01 / 315.01
 *   GET  /mercos/empresa/:id                    parâmetros (tokens nunca voltam: só possui_*)             1014.01 / 315.01
 *   PUT  /mercos/empresa/:id                    grava (token vazio mantém o atual)                        1014.03 / 315.03
 *   POST /mercos/testar                         testa com o gravado + o digitado (só consultas)           1014.06 / 315.03
 *   GET  /mercos/segmentos?empresa=             segmentos de clientes da Mercos (só consulta)             1014.01 / 315.01 / 433.11
 *   GET  /mercos/vinculos/:tipo/:id             vínculo do registro com a Mercos em cada empresa          1014.01 / 315.01 / 433.11
 *   PUT  /mercos/vinculos/:tipo/:id             grava as empresas enviadas (tudo ou nada)                 1014.03 / 315.03 / 433.11
 *   GET  /mercos/colaborador/:id                código do colaborador na Mercos e setor por tipo de pedido, por empresa 1014.01 / 315.01 / 433.11
 *   PUT  /mercos/colaborador/:id                grava por empresa { empresas: [{ empresa_id, mercos_id, setores }] } (tudo ou nada) 1014.03 / 315.03 / 433.11
 */

const PERMISSOES = {
    consultar: ['1014.01', '315.01'],
    alterar: ['1014.03', '315.03'],
    testar: ['1014.06', '315.03'],
    vinculos: ['1014.01', '315.01', '433.11'],
    vincular: ['1014.03', '315.03', '433.11'],
};
const CAMINHO_1014 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 1014 - Parâmetros das integrações';
const CAMINHO_433 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Configurações &gt; 433 - Integrações MaestriaTech';
const FUNCOES = {
    consultar: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01)`,
    alterar: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03)`,
    testar: `${CAMINHO_1014} &gt; Marcar Testar conexão (1014.06)`,
    vinculos: `${CAMINHO_1014} &gt; Marcar Consultar (1014.01) — ou ${CAMINHO_433} &gt; Marcar Sincronizar Dados Mercos (433.11)`,
    vincular: `${CAMINHO_1014} &gt; Marcar Alterar (1014.03) — ou ${CAMINHO_433} &gt; Marcar Sincronizar Dados Mercos (433.11)`,
};
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';
const P = () => bancoEmpresa.prefixo();
const texto = (v) => String(v ?? '').trim();
const ROTULOS = {
    ativo: 'Integração ativa', processado_por: 'Processada por', application_token: 'ApplicationToken', company_token: 'CompanyToken',
    ...Object.fromEntries(configuracao.CAMPOS.map((c) => [c.campo, c.rotulo])),
    calculo_estoque: 'Cálculo do estoque enviado', componentes_estoque: 'Fórmula do estoque customizado', pedidos_como: 'Pedidos da Mercos entram como',
    setores_estoque: 'Setores de estoque somados', tabelas_preco: 'Tabelas de preço enviadas', tipos_pedido_status: 'Status inicial por tipo de pedido',
};
const LOG = { tabela: 'integracao_mercos', entidade: 'Integração Mercos', rotulos: ROTULOS };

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
function erroInterno(res, onde, erro, mensagem) {
    console.error(`Erro em mercos_configuracao.${onde}:`, erro && erro.message);
    if (erro instanceof configuracao.ErroConfiguracao) return res.status(409).json({ message: erro.message });
    return res.status(500).json({ message: mensagem });
}

/** Parâmetros para a tela (sem segredos), também para a empresa que ainda não tem linha. */
async function paraTela(empresaId) {
    const conf = await configuracao.configuracao(empresaId);
    const base = conf ? { configurado: true, ...configuracao.paraTela(conf) } : configuracao.padraoTela(empresaId);
    return {
        ...base,
        ...(await configuracao.listas(conf ? conf.id : 0)),
        ambiente: { cifra_configurada: configuracao.cifraDisponivel(), importacao_web_disponivel: tabelas.WEB_DISPONIVEL },
    };
}

/** Versão para o log: tokens só como "configurado"/"alterado"; listas como texto. */
function paraLog(t, trocados = {}) {
    if (!t || !t.configurado) return null;
    const r = {};
    for (const campo of Object.keys(ROTULOS)) r[campo] = t[campo];
    r.application_token = trocados.application_token || (t.possui_application_token ? 'configurado' : '');
    r.company_token = trocados.company_token || (t.possui_company_token ? 'configurado' : '');
    r.componentes_estoque = (t.componentes_estoque || []).map((k) => (configuracao.COMPONENTES_ESTOQUE.find((c) => c.chave === k) || {}).rotulo || k).join(', ');
    r.setores_estoque = (t.setores_estoque || []).map((x) => `${x.setor}${x.nome ? ` - ${x.nome}` : ''}`).join(', ');
    r.tabelas_preco = (t.tabelas_preco || []).map((x) => `${x.tabela}${x.padrao === 'S' ? ' (padrão)' : ''}`).join(', ');
    r.tipos_pedido_status = (t.tipos_pedido_status || []).map((x) => `${x.tipo} → ${x.status || '-'}`).join(', ');
    return r;
}

const inteiroOuNulo = (v) => (v === null || v === undefined || texto(v) === '' ? null : (/^\d+$/.test(texto(v)) ? Number(texto(v)) : NaN));

/** Confere se os códigos existem: [[codigo, banco, tabela, rótulo, coluna?]] → lista de problemas. */
async function inexistentes(lista) {
    const problemas = [];
    for (const [codigo, banco, tabela, rotulo, coluna = 'CODIGO'] of lista) {
        if (!(codigo > 0)) continue;
        const [x] = await db_principal.query(`SELECT 1 x FROM ${P()}_${banco}.${tabela} WHERE ${coluna} = :c`, { type: QueryTypes.SELECT, replacements: { c: codigo } });
        if (!x) problemas.push(`${rotulo} ${codigo} não existe`);
    }
    return problemas;
}

// ------------------------------------------------------------------------------------------- empresas e parâmetros

module.exports.empresas = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Mercos', 'consultar');
        const empresas = await db_principal.query(`SELECT e.FILIAL AS codigo, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) AS nome,
                MAX(i.INTEGRACAO_MERCOS = 'ATIVO') AS ativa, MAX(IFNULL(i.PROCESSADO_POR, '') = 'WEB') AS web, COUNT(i.ID) AS configurada
              FROM ${P()}_principal.empresas e LEFT JOIN ${P()}_principal.integracao_mercos i ON i.EMPRESA_ID = e.FILIAL
             WHERE 1 = 1 ${await filiais.condicao(req, 'e.FILIAL')}
             GROUP BY e.FILIAL ORDER BY e.FILIAL`, { type: QueryTypes.SELECT });
        res.json({
            data: empresas.map((e) => ({
                codigo: Number(e.codigo), nome: e.nome || '', configurada: Number(e.configurada) > 0, ativa: Number(e.ativa) === 1,
                processado_por: Number(e.web) === 1 ? 'WEB' : 'DESKTOP',
            })),
        });
    } catch (erro) { erroInterno(res, 'empresas', erro, 'Erro ao consultar as empresas da integração Mercos.'); }
};

module.exports.obter = async function (req, res) {
    try {
        if (!await temPermissao(req, 'consultar')) return semPermissao(res, 'consultar a integração Mercos', 'consultar');
        if (!await empresaExiste(req.params.id, req)) return res.status(404).json({ message: NAO_LIBERADA });
        res.json({ ...(await paraTela(req.params.id)), componentes_disponiveis: configuracao.COMPONENTES_ESTOQUE.map(({ chave, rotulo }) => ({ chave, rotulo })) });
    } catch (erro) { erroInterno(res, 'obter', erro, 'Erro ao consultar a integração Mercos.'); }
};

/** Valida o corpo do PUT contra o que está gravado. Devolve { valores, listas, problemas }. */
async function validarCorpo(b, antes) {
    const problemas = [];
    const valor = (campo) => (b[campo] !== undefined ? b[campo] : antes[campo]);
    const valores = {};
    for (const c of configuracao.CAMPOS) {
        const v = valor(c.campo);
        switch (c.tipo) {
            case 'sn': valores[c.campo] = texto(v).toUpperCase() === 'S' ? 'S' : 'N'; break;
            case 'lista': {
                const t = texto(v).toUpperCase() || c.padrao;
                if (!c.opcoes.includes(t)) problemas.push(`${c.rotulo}: valor inválido`);
                valores[c.campo] = t;
                break;
            }
            case 'codigo': {
                const n = inteiroOuNulo(v);
                if (Number.isNaN(n)) problemas.push(`${c.rotulo}: código inválido`);
                valores[c.campo] = Number(n) > 0 ? n : null;
                break;
            }
            case 'inteiro': {
                const n = texto(v) === '' ? c.padrao : Number(texto(v));
                if (!Number.isInteger(n) || n < c.min || n > c.max) problemas.push(`${c.rotulo}: informe um número inteiro de ${c.min} a ${c.max}`);
                valores[c.campo] = Number.isInteger(n) ? n : c.padrao;
                break;
            }
            case 'data': {
                let d = v ? texto(v).replace('T', ' ') : null;
                if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) d += ' 00:00:00';
                if (d && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(d)) d += ':00';
                if (d && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(d)) problemas.push(`${c.rotulo}: data inválida`);
                valores[c.campo] = d || null;
                break;
            }
            case 'cor': {
                const n = configuracao.hexParaCor(v);
                if (n === null) problemas.push(`${c.rotulo}: cor inválida (#rrggbb)`);
                valores[c.campo] = n === null ? 0 : n;
                break;
            }
            default: {
                const t = texto(v);
                if (t.length > c.max) problemas.push(`${c.rotulo}: no máximo ${c.max} caracteres`);
                valores[c.campo] = t;
            }
        }
    }
    valores.url = valores.url || configuracao.URL_PADRAO;
    if (valores.url && (!/^https:\/\/[^\s/]+/i.test(valores.url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(valores.url))) problemas.push('Endereço da API inválido (comece com https://)');

    const ativo = texto(valor('ativo')).toUpperCase() === 'S' ? 'S' : 'N';
    const processadoPor = texto(valor('processado_por')).toUpperCase() === 'WEB' ? 'WEB' : 'DESKTOP';
    if (processadoPor === 'WEB' && antes.processado_por !== 'WEB' && !tabelas.WEB_DISPONIVEL) {
        problemas.push('A importação dos pedidos e o envio pelo MaestriaTech ainda não estão disponíveis: mantenha "Quem processa" = MaestriaTech desktop');
    }
    const calculo = texto(valor('calculo_estoque')).toUpperCase() || 'ESTOQUE_REAL';
    if (!configuracao.CALCULOS_ESTOQUE.includes(calculo)) problemas.push('Cálculo do estoque inválido (ESTOQUE_REAL ou ESTOQUE_CUSTOMIZADO)');
    const componentes = valor('componentes_estoque');
    const validos = new Set(configuracao.COMPONENTES_ESTOQUE.map((c) => c.chave));
    if (!Array.isArray(componentes) || componentes.some((k) => !validos.has(k))) problemas.push('Fórmula do estoque customizado: componente inválido');
    const pedidosComo = texto(valor('pedidos_como')).toUpperCase() || 'PEDIDO';
    if (!configuracao.PEDIDOS_COMO.includes(pedidosComo)) problemas.push('"Pedidos da Mercos entram como" inválido (PEDIDO ou ORCAMENTO)');

    // Listas (trocadas inteiras quando vêm na tela)
    const listas = {};
    if (b.setores_estoque !== undefined) {
        const l = Array.isArray(b.setores_estoque) ? [...new Set(b.setores_estoque.map((x) => Number(x && x.setor !== undefined ? x.setor : x)))] : null;
        if (!l || l.some((x) => !(x > 0))) problemas.push('Setores de estoque inválidos');
        listas.setores = l || [];
    }
    if (b.tabelas_preco !== undefined) {
        const l = Array.isArray(b.tabelas_preco) ? b.tabelas_preco.map((x) => ({ tabela: Number(x && x.tabela), padrao: texto(x && x.padrao).toUpperCase() === 'S' ? 'S' : 'N' })) : null;
        if (!l || l.some((x) => !(x.tabela > 0))) problemas.push('Tabelas de preço inválidas');
        else {
            if (new Set(l.map((x) => x.tabela)).size !== l.length) problemas.push('Tabela de preço repetida');
            if (l.length && l.filter((x) => x.padrao === 'S').length !== 1) problemas.push('Marque uma (e só uma) tabela de preço como padrão: ela dá o preço do produto na Mercos');
        }
        listas.tabelas = l || [];
    }
    if (b.tipos_pedido_status !== undefined) {
        const l = Array.isArray(b.tipos_pedido_status) ? b.tipos_pedido_status.map((x) => ({ tipo: Number(x && x.tipo), status: Number(x && x.status) })) : null;
        if (!l || l.some((x) => !(x.tipo > 0) || !(x.status > 0))) problemas.push('Status por tipo de pedido: escolha o tipo e o status em cada linha');
        else if (new Set(l.map((x) => x.tipo)).size !== l.length) problemas.push('Status por tipo de pedido: tipo de pedido repetido');
        listas.tipos = l || [];
    }

    problemas.push(...await inexistentes([
        ...configuracao.CAMPOS.filter((c) => c.tipo === 'codigo').map((c) => [valores[c.campo], c.ref[0], c.ref[1], c.ref[2], c.ref[3]]),
        ...(listas.setores || []).map((x) => [x, 'principal', 'setores', 'Setor de estoque']),
        ...(listas.tabelas || []).map((x) => [x.tabela, 'publico', 'tab_precos', 'Tabela de preço']),
        ...(listas.tipos || []).flatMap((x) => [[x.tipo, 'publico', 'tipos_pedidos', 'Tipo de pedido'], [x.status, 'publico', 'cad_status', 'Status']]),
    ]));

    // Com a web processando, o que a importação exige (o desktop recusava o pedido sem setor de estoque)
    if (ativo === 'S' && processadoPor === 'WEB') {
        if (!valores.setor_estoque_id) problemas.push('Para importar pelo MaestriaTech, escolha o setor de estoque padrão do pedido');
        if (!valores.tipo_recebimento_padrao_id) problemas.push('Para importar pelo MaestriaTech, escolha o tipo de recebimento padrão');
        if (calculo === 'ESTOQUE_CUSTOMIZADO' && !(componentes || []).length) problemas.push('Com o estoque customizado, marque ao menos um componente da fórmula');
    }
    return { valores, listas, ativo, processadoPor, calculo, componentes: Array.isArray(componentes) ? componentes : [], pedidosComo, problemas };
}

module.exports.salvar = async function (req, res) {
    if (!await temPermissao(req, 'alterar')) return semPermissao(res, 'alterar a integração Mercos', 'alterar');
    const empresaId = req.params.id;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const b = req.body || {};
        const antes = await paraTela(empresaId);
        const v = await validarCorpo(b, antes);
        const problemas = v.problemas;

        const novos = {};
        for (const [campo, rotulo] of configuracao.CAMPOS_SEGREDO) {
            const t = texto(b[campo]);
            if (t.length > 200) problemas.push(`${rotulo} aceita no máximo 200 caracteres`);
            if (t) novos[campo] = t;
        }
        // Tokens que valerão depois de gravar (os da web; os do desktop só valem enquanto a web não grava os dela)
        const linhaAtual = await configuracao.linha(empresaId);
        const confAtual = configuracao.montar(linhaAtual);
        let credenciais = {};
        if (confAtual && !confAtual.erroCredenciais && linhaAtual.CREDENCIAIS_WEB) credenciais = configuracao.decifrarCredenciais(empresaId, linhaAtual.CREDENCIAIS_WEB);
        else if (confAtual && confAtual.tokensDoDesktop) credenciais = { application_token: confAtual.applicationToken, company_token: confAtual.companyToken };
        credenciais = { ...credenciais, ...novos };
        if (v.ativo === 'S') {
            const falta = configuracao.CAMPOS_SEGREDO.filter(([k]) => !credenciais[k]).map(([, r]) => r);
            if (falta.length) problemas.push(`Para ligar, informe: ${falta.join(', ')}`);
        }
        // O SAX desktop lê os tokens das colunas dele: o token novo vai também para elas (varchar(50) no desktop). Com o SAX
        // Web importando os pedidos (etapa 2), o desktop continua enviando a fila SAX → Mercos até a etapa 3 e precisa deles.
        const paraDesktop = Object.keys(novos).length > 0;
        if (paraDesktop) {
            configuracao.CAMPOS_SEGREDO.filter(([k]) => novos[k] && novos[k].length > 50).forEach(([, r]) => problemas.push(`${r} aceita no máximo 50 caracteres (limite do MaestriaTech desktop)`));
        }
        if (problemas.length) return res.status(422).json({ message: `Revise os campos: ${problemas.join('; ')}.`, campos: problemas });

        // Só cifra quando há token novo ou a web já tinha os dela (sem isso, os do desktop continuam valendo como estão)
        const cifradas = Object.keys(novos).length || (linhaAtual && linhaAtual.CREDENCIAIS_WEB)
            ? configuracao.cifrarCredenciais(empresaId, credenciais) : null;
        const web = v.processadoPor === 'WEB';
        const sets = ['INTEGRACAO_MERCOS = :ativo', 'PROCESSADO_POR = :processado', 'CREDENCIAIS_WEB = :credenciais',
            'SINCRONIZAR_ESTOQUE = :calculo', 'FORMULA_ESTOQUE = :formula', 'TIPO_PEDIDO_MERCOS = :tipoPedidoMercos', 'SINCRONIZAR_PEDIDOS_ORCAMENTOS = :pedidosComo',
            ...configuracao.CAMPOS.map((c) => `${c.coluna} = :${c.campo}`), 'DATA_ALTERACAO_WEB = NOW()',
            ...(paraDesktop ? ['APPLICATION_TOKEN_MERCOS = :tokenApp', 'COMPANY_TOKEN_MERCOS = :tokenCompany'] : [])];
        const repl = {
            empresa: Number(empresaId), ativo: v.ativo === 'S' ? 'ATIVO' : 'INATIVO', processado: web ? 'WEB' : null, credenciais: cifradas,
            calculo: v.calculo, formula: configuracao.formulaDosComponentes(v.componentes) || null,
            tipoPedidoMercos: v.pedidosComo === 'ORCAMENTO' ? 'ORCAMENTOS' : 'PEDIDOS', pedidosComo: v.pedidosComo,
            ...v.valores,
            // Colunas de código do desktop: 0 = nenhum (o desktop grava 0)
            ...Object.fromEntries(configuracao.CAMPOS.filter((c) => c.tipo === 'codigo').map((c) => [c.campo, v.valores[c.campo] || (['TIPO_RECEBIMENTO_PADRAO_ID', 'FORMA_PAGAMENTO_PADRAO_ID'].includes(c.coluna) ? null : 0)])),
            // A automação do desktop continua como escolhida: com a web processando, o desktop (versão com o ajuste da etapa 2)
            // pula a importação de pedidos dessa empresa e segue enviando a fila SAX → Mercos
            automatica_desktop: v.valores.automatica_desktop,
            tokenApp: credenciais.application_token || null, tokenCompany: credenciais.company_token || null,
        };
        await db_principal.transaction(async (t) => {
            let integracaoId = linhaAtual ? linhaAtual.ID : null;
            if (!linhaAtual) {
                await db_principal.query(`INSERT INTO ${P()}_principal.integracao_mercos (EMPRESA_ID, INTEGRACAO_MERCOS) VALUES (:empresa, 'INATIVO')`, { type: QueryTypes.INSERT, replacements: repl, transaction: t });
                const [nova] = await db_principal.query(`SELECT ID FROM ${P()}_principal.integracao_mercos WHERE EMPRESA_ID = :empresa ORDER BY ID LIMIT 1`, { type: QueryTypes.SELECT, replacements: repl, transaction: t });
                integracaoId = nova.ID;
            }
            await db_principal.query(`UPDATE ${P()}_principal.integracao_mercos SET ${sets.join(', ')} WHERE ID = :id`, { type: QueryTypes.UPDATE, replacements: { ...repl, id: integracaoId }, transaction: t });
            const trocar = async (tabela, linhas, colunas) => {
                await db_principal.query(`DELETE FROM ${P()}_principal.${tabela} WHERE INTEGRACAO_MERCOS_ID = :id`, { replacements: { id: integracaoId }, transaction: t });
                for (const l of linhas) {
                    await db_principal.query(`INSERT INTO ${P()}_principal.${tabela} (INTEGRACAO_MERCOS_ID, ${Object.keys(colunas).join(', ')}) VALUES (:id, ${Object.keys(colunas).map((k) => `:${k}`).join(', ')})`,
                        { replacements: { id: integracaoId, ...Object.fromEntries(Object.entries(colunas).map(([k, f]) => [k, f(l)])) }, transaction: t });
                }
            };
            if (v.listas.setores) await trocar('mercos_setor_estoque', v.listas.setores, { SETOR_ESTOQUE_ID: (x) => x });
            if (v.listas.tabelas) await trocar('mercos_tabela_preco', v.listas.tabelas, { TABELA_PRECO_ID: (x) => x.tabela, PADRAO: (x) => x.padrao });
            if (v.listas.tipos) await trocar('mercos_tipo_pedido', v.listas.tipos, { TIPO_PEDIDO_ID: (x) => x.tipo, STATUS_PEDIDO_ID: (x) => x.status });
        });
        const depois = await paraTela(empresaId);
        const trocados = Object.fromEntries(Object.keys(novos).map((k) => [k, antes[`possui_${k}`] ? 'alterado' : 'configurado']));
        await auditoria.registrar(req, {
            ...LOG, registroId: Number(empresaId), acao: linhaAtual ? 'A' : 'I', descricao: `empresa ${empresaId}`,
            antes: linhaAtual ? paraLog(antes) : null, depois: paraLog(depois, trocados),
        });
        if (v.ativo === 'S') {
            await require('../parametro/integracoes').registrarAtivacao(req, Number(empresaId), 'mercos')
                .catch((e) => console.error('Mercos: falha ao registrar a ativação na loja de integrações:', e.message));
        }
        res.json({ message: 'Integração Mercos salva.', data: depois });
    } catch (erro) { erroInterno(res, 'salvar', erro, 'Erro ao salvar a integração Mercos.'); }
};

/** Empresa para o cliente HTTP com o gravado e o digitado na tela (campos vazios usam os gravados). */
async function empresaParaTeste(b, empresaId) {
    const gravada = (await configuracao.configuracao(empresaId)) || configuracao.montar({ EMPRESA_ID: empresaId, INTEGRACAO_MERCOS: 'INATIVO' });
    return {
        filial: Number(empresaId), url: configuracao.urlBase(texto(b.url) || gravada.urlBase),
        application_token: texto(b.application_token) || gravada.applicationToken, company_token: texto(b.company_token) || gravada.companyToken,
    };
}

/**
 * Testar conexão: só consultas (nada é gravado na Mercos). GET /formas_pagamento, /condicoes_pagamento e /segmentos.
 * Devolve { ok, motivo?, formas_pagamento, condicoes_pagamento, segmentos, avisos }.
 */
module.exports.testar = async function (req, res) {
    if (!await temPermissao(req, 'testar')) return semPermissao(res, 'testar a integração Mercos', 'testar');
    const b = req.body || {};
    const empresaId = b.empresa_id ?? b.empresa ?? req.query.empresa;
    try {
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const empresa = await empresaParaTeste(b, empresaId);
        if (!empresa.application_token || !empresa.company_token) return res.json({ ok: false, motivo: 'Informe o ApplicationToken e o CompanyToken.' });
        const api = module.exports.criarCliente();
        const lista = (j) => (Array.isArray(j) ? j : []).filter((x) => !x.excluido).map((x) => ({ id: Number(x.id), nome: texto(x.nome) }));
        let formas;
        try {
            formas = lista(await api.get(empresa, '/formas_pagamento'));
        } catch (erro) {
            return res.json({ ok: false, motivo: erro.message, status: erro.status });
        }
        const avisos = [];
        const opcional = async (caminho, nome) => {
            try { return lista(await api.get(empresa, caminho)); } catch (erro) { avisos.push(`Não foi possível ler ${nome}: ${erro.message}`); return []; }
        };
        res.json({
            ok: true, formas_pagamento: formas, condicoes_pagamento: await opcional('/condicoes_pagamento', 'as condições de pagamento'),
            segmentos: await opcional('/segmentos', 'os segmentos de clientes'), avisos,
        });
    } catch (erro) { erroInterno(res, 'testar', erro, 'Erro ao testar a integração Mercos.'); }
};
/** Cliente HTTP da Mercos (trocado nos testes). */
module.exports.criarCliente = () => criarCliente();

module.exports.segmentos = async function (req, res) {
    try {
        if (!await temPermissao(req, 'vinculos')) return semPermissao(res, 'consultar a integração Mercos', 'vinculos');
        const empresaId = req.query.empresa;
        if (!await empresaExiste(empresaId, req)) return res.status(404).json({ message: NAO_LIBERADA });
        const conf = await configuracao.configuracao(empresaId);
        if (!configuracao.acessoCompleto(conf)) return res.status(409).json({ message: `A empresa ${empresaId} não tem os tokens da Mercos configurados (Integrações > Mercos).` });
        const json = await module.exports.criarCliente().get(configuracao.paraCliente(conf), '/segmentos');
        res.json({ data: (Array.isArray(json) ? json : []).filter((x) => !x.excluido).map((x) => ({ id: Number(x.id), nome: texto(x.nome) })) });
    } catch (erro) {
        if (erro && erro.status) return res.status(erro.status === 404 ? 404 : 502).json({ message: erro.message });
        erroInterno(res, 'segmentos', erro, 'Erro ao consultar os segmentos da Mercos.');
    }
};

// ------------------------------------------------------------------------------------------------ vínculos

function tipoDe(req, res) {
    const tipo = String(req.params.tipo || '').toLowerCase();
    if (!vinculos.TIPOS[tipo]) { res.status(404).json({ message: `Tipo inválido: use ${Object.keys(vinculos.TIPOS).join(', ')}.` }); return null; }
    if (!/^\d+$/.test(String(req.params.id || '')) || !(Number(req.params.id) > 0)) {
        res.status(422).json({ message: 'Código inválido.', erros: ['Código inválido.'] });
        return null;
    }
    return tipo;
}
const naoEncontrado = (tipo, id) => `${vinculos.TIPOS[tipo].artigo.replace(/^./, (c) => c.toUpperCase())} ${id} não foi encontrad${vinculos.TIPOS[tipo].artigo.startsWith('a ') ? 'a' : 'o'}.`;

async function empresasLiberadas(req, transaction = null) {
    const lista = await vinculos.empresasDaIntegracao(transaction);
    const saida = [];
    for (const e of lista) if (await filiais.liberada(req, e.empresa)) saida.push(e);
    return saida;
}

async function montarResposta(tipo, reg, empresas) {
    const mapa = await vinculos.vinculos(tipo, reg.codigo, empresas.map((e) => e.empresa));
    return {
        tipo, id: Number(reg.codigo), descricao: reg.descricao || '', ativo: reg.ativo,
        integrar_por_empresa: vinculos.TIPOS[tipo].flag, segmento: !!vinculos.TIPOS[tipo].segmento,
        ...(vinculos.TIPOS[tipo].unidade ? { unidades: await vinculos.unidadesDoProduto(reg.codigo) } : {}),
        conflitos: await vinculos.conflitos(tipo, reg.codigo, mapa),
        empresas: empresas.map((e) => ({
            empresa_id: e.empresa, empresa_nome: e.nome, integracao_ativa: e.ativo ? 'S' : 'N', processado_por: e.processado_por, ...mapa.get(e.empresa),
        })),
    };
}

module.exports.vinculos = async function (req, res) {
    try {
        if (!await temPermissao(req, 'vinculos')) return semPermissao(res, 'consultar o vínculo com a Mercos', 'vinculos');
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: naoEncontrado(tipo, req.params.id) });
        res.json({ ...(await montarResposta(tipo, reg, await empresasLiberadas(req))), pode_alterar: await temPermissao(req, 'vincular') });
    } catch (erro) { erroInterno(res, 'vinculos', erro, 'Erro ao consultar o vínculo com a Mercos.'); }
};

module.exports.salvarVinculos = async function (req, res) {
    if (!await temPermissao(req, 'vincular')) return semPermissao(res, 'alterar o vínculo com a Mercos', 'vincular');
    try {
        const tipo = tipoDe(req, res);
        if (!tipo) return;
        const reg = await vinculos.registro(tipo, req.params.id);
        if (!reg) return res.status(404).json({ message: naoEncontrado(tipo, req.params.id) });
        const liberadas = await empresasLiberadas(req);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração Mercos (Parâmetros e Configurações > Integrações > Mercos).' });
        const T = vinculos.TIPOS[tipo];
        const unidades = T.unidade ? await vinculos.unidadesDoProduto(reg.codigo) : [];
        const { empresas, erros } = vinculos.validar(tipo, req.body || {}, liberadas.map((e) => e.empresa), unidades.map((u) => u.unidade_id));
        if (erros.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${erros.join('<br>')}`, erros });
        const idsEmpresas = empresas.map((e) => e.empresa);
        const antes = await vinculos.vinculos(tipo, reg.codigo, idsEmpresas);
        const usados = await vinculos.codigosEmUso(tipo, reg.codigo, empresas, antes);
        if (usados.length) {
            const lista = usados.map((u) => `Empresa ${u.empresa}: o código ${u.codigo} já é d${T.artigo} ${u.registro}${u.descricao ? ` (${u.descricao})` : ''}`);
            return res.status(422).json({ message: `Código da Mercos já usado por outro registro na mesma empresa (cada código da Mercos aponta para um só registro do MaestriaTech):<br>${lista.join('<br>')}`, erros: lista, usados });
        }
        await db_principal.transaction(async (t) => vinculos.gravar(tipo, reg.codigo, empresas, t));
        const depois = await vinculos.vinculos(tipo, reg.codigo, idsEmpresas);
        const nomes = new Map(liberadas.map((e) => [e.empresa, e.nome]));
        const siglas = new Map(unidades.map((u) => [u.unidade_id, u.sigla]));
        const a = vinculos.paraLog(tipo, antes, nomes, siglas);
        const d = vinculos.paraLog(tipo, depois, nomes, siglas);
        await auditoria.registrar(req, {
            tabela: vinculos.TABELA_LOG[tipo], entidade: T.entidade, registroId: Number(reg.codigo), acao: 'A', antes: a.valores, depois: d.valores,
            rotulos: { ...a.rotulos, ...d.rotulos }, descricao: `${reg.descricao || reg.codigo}: vínculo com a Mercos`,
        });
        // Registro marcado para a Mercos entra na fila da empresa (a regra de cada empresa é conferida ao enfileirar)
        await require('../../services/integracao/mercos/enfileirar').aoMarcarVinculo(tipo, Number(reg.codigo));
        res.json({ message: 'Vínculo com a Mercos gravado.', ...(await montarResposta(tipo, reg, liberadas)), pode_alterar: true });
    } catch (erro) { erroInterno(res, 'salvarVinculos', erro, 'Erro ao gravar o vínculo com a Mercos.'); }
};

/**
 * Vínculo do colaborador por empresa liberada (código do usuário na Mercos e setores por tipo de pedido de cada
 * empresa; origem 'desktop' = o do desktop, que vale enquanto a base usa uma conta Mercos só).
 */
async function respostaColaborador(reg, liberadas) {
    const ids = liberadas.map((e) => e.empresa);
    const lista = await colaboradorMercos.porEmpresa(reg.codigo, ids);
    const porId = new Map(lista.map((x) => [x.empresa, x]));
    return {
        id: Number(reg.codigo), nome: reg.nome || '', ativo: reg.ativo,
        ...(await colaboradorMercos.opcoes(ids)),
        empresas: liberadas.map((e) => {
            const x = porId.get(e.empresa) || {};
            return {
                empresa_id: e.empresa, empresa_nome: e.nome, integracao_ativa: e.ativo ? 'S' : 'N', processado_por: e.processado_por,
                mercos_id: x.mercos_id || null, mercos_origem: x.mercos_origem || '', setores_por_tipo: x.setores || [], setores_origem: x.setores_origem || '',
            };
        }),
    };
}

module.exports.colaborador = async function (req, res) {
    try {
        if (!await temPermissao(req, 'vinculos')) return semPermissao(res, 'consultar o vínculo com a Mercos', 'vinculos');
        const reg = await colaboradorMercos.colaborador(req.params.id);
        if (!reg) return res.status(404).json({ message: `O colaborador ${req.params.id} não foi encontrado.` });
        res.json({ ...(await respostaColaborador(reg, await empresasLiberadas(req))), pode_alterar: await temPermissao(req, 'vincular') });
    } catch (erro) { erroInterno(res, 'colaborador', erro, 'Erro ao consultar o vínculo do colaborador com a Mercos.'); }
};

module.exports.salvarColaborador = async function (req, res) {
    if (!await temPermissao(req, 'vincular')) return semPermissao(res, 'alterar o vínculo com a Mercos', 'vincular');
    try {
        const reg = await colaboradorMercos.colaborador(req.params.id);
        if (!reg) return res.status(404).json({ message: `O colaborador ${req.params.id} não foi encontrado.` });
        const liberadas = await empresasLiberadas(req);
        if (!liberadas.length) return res.status(409).json({ message: 'Nenhuma empresa liberada para você tem a integração Mercos (Parâmetros e Configurações > Integrações > Mercos).' });
        const ops = await colaboradorMercos.opcoes(liberadas.map((e) => e.empresa));
        const setoresDoUsuario = ops.setores.map((s) => s.valor);
        const idsEmpresas = liberadas.map((e) => e.empresa);
        const v = colaboradorMercos.validarEmpresas(req.body || {}, idsEmpresas, ops.tipos_pedido.map((t) => t.valor), setoresDoUsuario,
            new Map(ops.setores.map((x) => [x.valor, x.empresa])));
        if (v.erros.length) return res.status(422).json({ message: `Corrija antes de gravar:<br>${v.erros.join('<br>')}`, erros: v.erros });
        // Um usuário da Mercos aponta para um só colaborador em cada empresa (cada conta tem os seus números)
        const usados = await colaboradorMercos.codigosEmUsoEmpresas(reg.codigo, v.empresas);
        if (usados.length) {
            const erros = usados.map((u) => `Empresa ${u.empresa}: o código ${u.codigo} da Mercos já é do colaborador ${u.colaborador}${u.nome ? ` (${u.nome})` : ''}.`);
            return res.status(422).json({ message: `Cada usuário da Mercos aponta para um só colaborador do MaestriaTech:<br>${erros.join('<br>')}`, erros, usados });
        }
        const nomes = new Map(liberadas.map((e) => [e.empresa, e.nome]));
        const gravadas = v.empresas.map((e) => e.empresa);
        const antes = colaboradorMercos.paraLogEmpresas(await colaboradorMercos.porEmpresa(reg.codigo, gravadas), nomes);
        await db_principal.transaction(async (t) => colaboradorMercos.gravarEmpresas(reg.codigo, v.empresas, setoresDoUsuario, t));
        const depois = colaboradorMercos.paraLogEmpresas(await colaboradorMercos.porEmpresa(reg.codigo, gravadas), nomes);
        await auditoria.registrar(req, {
            tabela: 'cad_vend', entidade: 'Colaborador', registroId: Number(reg.codigo), acao: 'A', antes: antes.valores, depois: depois.valores,
            rotulos: { ...antes.rotulos, ...depois.rotulos }, descricao: `${reg.nome || reg.codigo}: vínculo com a Mercos`,
        });
        res.json({ message: 'Vínculo com a Mercos gravado.', ...(await respostaColaborador(reg, liberadas)), pode_alterar: true });
    } catch (erro) {
        if (erro && /unq_usuario_mercos_id|Duplicate entry/i.test(String(erro.message || ''))) {
            return res.status(422).json({ message: 'O código da Mercos já é de outro colaborador: cada usuário da Mercos aponta para um só colaborador do MaestriaTech.' });
        }
        erroInterno(res, 'salvarColaborador', erro, 'Erro ao gravar o vínculo do colaborador com a Mercos.');
    }
};

module.exports.PERMISSOES = PERMISSOES;
module.exports.validarCorpo = validarCorpo;
