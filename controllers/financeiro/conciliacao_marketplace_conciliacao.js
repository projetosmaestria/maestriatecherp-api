const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const { lerGrupo } = require('../../services/marketplace/gateways/conversao');
const ml = require('../../services/marketplace/mercado_livre');
const baixa = require('../../services/financeiro/baixa');
const logAlteracao = require('../geral/log_alteracao');

/*
 * Financeiro > Conciliação marketplace — etapa 2: conta cadastrada à mão, importação do arquivo, vendas, baixa,
 * conciliação das devoluções, lançamentos avulsos, vínculo manual, diferença aceita, ignorar, lotes e estorno.
 * Regras: services/marketplace/mercado_livre/conciliacao.js; documentação: docs/conciliacao_marketplace/04_etapa2_arquivo.md.
 *
 * Permissão 465 - Conciliação de Arquivos MarketPlace (Financeiro > Recebimentos): .01 Acessar (consultar, exportar),
 * .02 Processar (importar, baixar, devolução, avulso, vínculo, diferença, ignorar), .03 Estornar, .04 Conectar conta (cadastro da
 * conta e dos parâmetros por tipo — a conta cadastrada à mão faz o papel da conexão até o OAuth do Mercado Livre).
 * Toda conta é de uma empresa (filial): só as empresas liberadas ao usuário (404 nas demais).
 */

const PERMISSOES = { acessar: '465.01', processar: '465.02', estornar: '465.03', conectar: '465.04' };
const FUNCOES = { '465.01': 'Acessar', '465.02': 'Processar', '465.03': 'Estornar', '465.04': 'Conectar conta' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Recebimentos &gt; 465 - Conciliação de Arquivos MarketPlace';

const pode = (req, codigo) => helper.verificarPermissao(codigo, req.userId);
function semPermissao(res, acao, codigo) {
    return res.status(403).json({
        message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${FUNCOES[codigo]} (${codigo})</small>`,
    });
}

function erroHttp(res, erro, padrao) {
    const conhecido = erro instanceof ml.conciliacao.ErroConciliacao || erro instanceof baixa.ErroBaixa || erro instanceof ml.contas.ErroConta;
    const status = conhecido && erro.status >= 400 && erro.status < 600 ? erro.status : 500;
    if (status >= 500) console.error(padrao, erro && (erro.stack || erro.message || erro));
    return res.status(status).json({ message: status >= 500 ? padrao : erro.message, ...(conhecido && erro.detalhes ? { detalhes: erro.detalhes } : {}) });
}

const NAO_ENCONTRADA = 'Conta do marketplace não encontrada ou de empresa não liberada para você (Cadastros > Colaboradores > Liberação de filial).';

/** Conta da rota, conferindo a empresa liberada. */
async function contaDaRota(req, res) {
    let id;
    try { id = helper.verificarDecodificarPk(req.params.id); } catch (e) { id = 0; }
    const conta = id ? await ml.contas.obter(id) : null;
    if (!conta || !(await filiais.liberada(req, conta.empresa_id))) {
        res.status(404).json({ message: NAO_ENCONTRADA });
        return null;
    }
    return conta;
}

/** Chave da venda para o histórico: "LV-2003|1-3/3" (Pagar.me, parcelas recebidas) → "LV-2003 (parcelas 1 a 3 de 3)". */
function nomeDaChave(chave) {
    const { numero, parcelas: p } = lerGrupo(chave);
    if (!p) return numero;
    return `${numero} (${p.inicio === p.fim ? `parcela ${p.inicio}` : `parcelas ${p.inicio} a ${p.fim}`} de ${p.total})`;
}

const LOG_CONTA = {
    tabela: 'marketplace_conta', entidade: 'Conta do marketplace',
    rotulos: {
        empresa_id: 'Empresa', usuario_externo_id: 'Número da conta', apelido: 'Nome da conta', conta_movimento_id: 'Conta movimento da carteira',
        conta_saque_id: 'Conta do saque', fornecedor_id: 'Fornecedor das tarifas', tipo_pagamento_id: 'Tipo de pagamento das tarifas', tolerancia: 'Tolerância', situacao_texto: 'Situação',
        empresas_faturamento: 'Empresas que faturam por esta conta',
    },
};
const contaLog = (c) => (c ? {
    empresa_id: c.empresa_id, usuario_externo_id: c.usuario_externo_id, apelido: c.apelido, conta_movimento_id: c.conta_movimento_id || '',
    conta_saque_id: c.conta_saque_id || '', fornecedor_id: c.fornecedor_id || '', tipo_pagamento_id: c.tipo_pagamento_id || '',
    tolerancia: c.tolerancia === null || c.tolerancia === undefined ? '' : Number(c.tolerancia), situacao_texto: c.situacao_texto,
    empresas_faturamento: (c.empresas_faturamento || []).join(', '),
} : null);

const LOG_LOTE = { tabela: 'conciliacao_financeiro_marketplace', entidade: 'Lote da conciliação marketplace' };
const LOG_MOV = { tabela: 'marketplace_movimento', entidade: 'Venda da conciliação marketplace' };
const LOG_TITULO = { R: { tabela: 'ct_receb', entidade: 'Título a receber' } };

/** Datas do filtro (AAAA-MM-DD); sem elas, o mês atual. */
function periodo(q) {
    const valida = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) ? String(d) : '');
    const hoje = baixa.banco.agora().data;
    const inicio = valida(q.data_inicial) || `${hoje.slice(0, 8)}01`;
    const fim = valida(q.data_final) || hoje;
    return inicio <= fim ? { inicio, fim } : { inicio: fim, fim: inicio };
}

// ---------------------------------------------------------------- contas

module.exports.salvarConta = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.conectar))) return semPermissao(res, 'cadastrar contas do marketplace', PERMISSOES.conectar);
        const b = req.body || {};
        const id = req.params.id ? helper.verificarDecodificarPk(req.params.id) : null;
        let antes = null;
        if (id) {
            antes = await ml.contas.obter(id);
            if (!antes || !(await filiais.liberada(req, antes.empresa_id))) return res.status(404).json({ message: NAO_ENCONTRADA });
        }
        const erros = [];
        // Shopee e Pagar.me só entram pela conexão (POST /contas/conectar e /contas/conectar_chave); aqui só se alteram os
        // dados delas. À mão: Mercado Livre ou Mercado Pago (movimentos do arquivo importado)
        const plataforma = antes ? antes.plataforma : String(b.plataforma || 'MERCADO_LIVRE').toUpperCase();
        if (!antes && !['MERCADO_LIVRE', 'MERCADO_PAGO'].includes(plataforma)) erros.push('Esta conta só pode ser cadastrada pela conexão.');
        const conectada = Boolean(antes && antes.manual !== 'S');
        const carteira = { SHOPEE: 'carteira da Shopee', 'PAGAR.ME': 'Pagar.me' }[plataforma] || 'Mercado Pago';
        const empresa = Number(b.empresa || (antes && antes.empresa_id));
        // O número da conta conectada vem do marketplace (no Pagar.me é o código do recebedor, com letras)
        const numero = conectada ? antes.usuario_externo_id : String(b.numero ?? (antes && antes.usuario_externo_id) ?? '').replace(/\D/g, '');
        if (!empresa || !(await filiais.liberada(req, empresa))) erros.push('Escolha a empresa (só as liberadas para você).');
        if (!conectada && !/^\d{5,20}$/.test(numero)) erros.push('Informe o número da conta do Mercado Livre/Mercado Pago (só números, o mesmo do nome do arquivo reserve-release-<número>-...).');
        if (!String(b.apelido || '').trim()) erros.push('Informe o nome da conta (ex.: Loja principal).');
        if (String(b.apelido || '').trim().length > 60) erros.push('O nome da conta aceita no máximo 60 caracteres.');
        if (!(Number(b.conta_movimento) > 0)) erros.push(`Escolha a conta movimento do ${carteira} (onde entram as baixas e as tarifas).`);
        const tol = b.tolerancia === '' || b.tolerancia === null || b.tolerancia === undefined ? null : Number(String(b.tolerancia).replace(',', '.'));
        if (tol !== null && (!Number.isFinite(tol) || tol < 0 || tol > 100)) erros.push('Tolerância inválida (de 0 a 100 reais; vazio = a da empresa).');
        const cod = (v) => Number(v) || 0;
        const existe = async (sql, c) => !c || (await baixa.banco.consultar(sql, { c })).length > 0;
        if (!(await existe(`SELECT CODIGO FROM ${baixa.banco.FIN()}.ct_mvto WHERE CODIGO = :c`, cod(b.conta_movimento)))) erros.push(`Conta movimento ${b.conta_movimento} não encontrada.`);
        if (!(await existe(`SELECT CODIGO FROM ${baixa.banco.FIN()}.ct_mvto WHERE CODIGO = :c`, cod(b.conta_saque)))) erros.push(`Conta do saque ${b.conta_saque} não encontrada.`);
        if (!(await existe(`SELECT CODIGO FROM ${baixa.banco.PUB()}.cad_forn WHERE CODIGO = :c`, cod(b.fornecedor)))) erros.push(`Fornecedor ${b.fornecedor} não encontrado.`);
        if (!(await existe(`SELECT CODIGO FROM ${baixa.banco.FIN()}.tip_rece WHERE CODIGO = :c`, cod(b.tipo_pagamento)))) erros.push(`Tipo de pagamento ${b.tipo_pagamento} não encontrado.`);
        if (cod(b.conta_saque) && cod(b.conta_saque) === cod(b.conta_movimento)) erros.push(`A conta do saque deve ser a conta do banco, diferente da conta do ${carteira}.`);
        // Outras empresas que faturam pela conta (chamado 52438): só as liberadas ao usuário e cadastradas; sem o campo, mantém
        let empresasFaturamento;
        if (b.empresas_faturamento !== undefined) {
            empresasFaturamento = ml.contas.listaEmpresas(b.empresas_faturamento).filter((n) => n !== empresa);
            const invalidas = String(Array.isArray(b.empresas_faturamento) ? b.empresas_faturamento.join(',') : (b.empresas_faturamento ?? ''))
                .split(/[,;\s]+/).filter((x) => x !== '' && !/^\d+$/.test(x));
            if (invalidas.length) erros.push(`Empresas que faturam por esta conta: código inválido (${invalidas.join(', ')}).`);
            const cadastradas = empresasFaturamento.length
                ? (await baixa.banco.consultar(`SELECT FILIAL AS filial FROM ${baixa.banco.PRI()}.empresas WHERE FILIAL IN (:lista)`, { lista: empresasFaturamento })).map((e) => Number(e.filial)) : [];
            for (const n of empresasFaturamento) {
                if (!cadastradas.includes(n)) erros.push(`Empresas que faturam por esta conta: empresa ${n} não encontrada.`);
                else if (!(await filiais.liberada(req, n))) erros.push(`Empresas que faturam por esta conta: a empresa ${n} não está liberada para você.`);
            }
            if (empresasFaturamento.join(',').length > 100) erros.push('Empresas que faturam por esta conta: escolha menos empresas.');
        }
        if (erros.length) return res.status(422).json({ message: `Revise os campos:<br>${erros.join('<br>')}`, erros });
        const r = await ml.contas.gravarManual({
            id, empresaId: empresa, numero, apelido: b.apelido, contaMovimento: b.conta_movimento, contaSaque: b.conta_saque,
            fornecedor: b.fornecedor, tipoPagamento: b.tipo_pagamento, tolerancia: tol, empresasFaturamento, usuarioId: req.userId,
            plataforma,
        });
        const depois = await ml.contas.obter(r.id);
        await auditoria.registrar(req, { ...LOG_CONTA, registroId: r.id, acao: r.novo ? 'I' : 'A', antes: contaLog(r.antes), depois: contaLog(depois), descricao: depois.apelido });
        res.status(r.novo ? 201 : 200).json({ data: depois, message: r.novo ? 'Conta cadastrada.' : 'Conta atualizada.' });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao gravar a conta do marketplace.');
    }
};

const LOG_PARAM = { tabela: 'marketplace_parametro', entidade: 'Parâmetros da conta do marketplace' };

module.exports.parametros = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.acessar)) && !(await pode(req, PERMISSOES.conectar))) return semPermissao(res, 'consultar os parâmetros da conta', PERMISSOES.acessar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        const params = await ml.conciliacao.parametros(conta, null);
        res.json({ data: params, tolerancia: await ml.conciliacao.tolerancia(conta, null), nomes: await nomesDosCodigos(conta, params) });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao consultar os parâmetros da conta.');
    }
};

/** Nomes dos cadastros usados na conta e nos parâmetros (para a tela mostrar "código - nome"). */
async function nomesDosCodigos(conta, params) {
    const b = baixa.banco;
    const juntar = (campo) => [...new Set(Object.values(params).map((p) => Number(p[campo]) || 0).filter(Boolean))];
    const contas = [conta.conta_movimento_id, conta.conta_saque_id].map(Number).filter(Boolean);
    const fornecedores = [...new Set([...juntar('fornecedor'), Number(conta.fornecedor_id) || 0].filter(Boolean))];
    const tipos = [...new Set([...juntar('tipo_pagamento'), Number(conta.tipo_pagamento_id) || 0].filter(Boolean))];
    const ler = async (lista, sql) => (lista.length ? Object.fromEntries((await b.consultar(sql, { c: lista })).map((l) => [l.codigo, l.nome])) : {});
    return {
        plano: await ler(juntar('plano'), `SELECT CODIGO AS codigo, NOME AS nome FROM ${b.PRI()}.plano_financeiro WHERE CODIGO IN (:c)`),
        centro: await ler(juntar('centro'), `SELECT CODIGO AS codigo, NOME AS nome FROM ${b.PRI()}.centro_custo WHERE CODIGO IN (:c)`),
        fornecedor: await ler(fornecedores, `SELECT CODIGO AS codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL) AS nome FROM ${b.PUB()}.cad_forn WHERE CODIGO IN (:c)`),
        tipo_pagamento: await ler(tipos, `SELECT CODIGO AS codigo, NOME AS nome FROM ${b.FIN()}.tip_rece WHERE CODIGO IN (:c)`),
        conta: await ler(contas, `SELECT CODIGO AS codigo, NOME AS nome FROM ${b.FIN()}.ct_mvto WHERE CODIGO IN (:c)`),
    };
}

module.exports.salvarParametros = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.conectar))) return semPermissao(res, 'alterar os parâmetros da conta do marketplace', PERMISSOES.conectar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        const tipos = (req.body && req.body.tipos) || {};
        const validos = Object.fromEntries(Object.entries(tipos).filter(([k]) => ml.conciliacao.tiposParametro(conta.plataforma).includes(k)));
        if (!Object.keys(validos).length) return res.status(422).json({ message: 'Nenhum parâmetro enviado.' });
        const erros = [];
        const existe = async (sql, c) => !c || (await baixa.banco.consultar(sql, { c })).length > 0;
        for (const [tipo, p] of Object.entries(validos)) {
            const nome = ml.tipos.rotulo(tipo, conta.plataforma);
            if (!(await existe(`SELECT CODIGO FROM ${baixa.banco.PRI()}.plano_financeiro WHERE CODIGO = :c`, Number(p.plano) || 0))) erros.push(`${nome}: plano financeiro ${p.plano} não encontrado.`);
            if (!(await existe(`SELECT CODIGO FROM ${baixa.banco.PRI()}.centro_custo WHERE CODIGO = :c`, Number(p.centro) || 0))) erros.push(`${nome}: centro de custo ${p.centro} não encontrado.`);
            if (!(await existe(`SELECT CODIGO FROM ${baixa.banco.PUB()}.cad_forn WHERE CODIGO = :c`, Number(p.fornecedor) || 0))) erros.push(`${nome}: fornecedor ${p.fornecedor} não encontrado.`);
            if (!(await existe(`SELECT CODIGO FROM ${baixa.banco.FIN()}.tip_rece WHERE CODIGO = :c`, Number(p.tipo_pagamento) || 0))) erros.push(`${nome}: tipo de pagamento ${p.tipo_pagamento} não encontrado.`);
        }
        if (erros.length) return res.status(422).json({ message: `Revise os campos:<br>${erros.join('<br>')}`, erros });
        const antes = await ml.conciliacao.parametros(conta, null);
        await ml.contas.gravarParametros(conta, validos, req.userId);
        const depois = await ml.conciliacao.parametros(conta, null);
        const plano = (x) => Object.fromEntries(Object.entries(x).flatMap(([tipo, p]) => [
            [`${tipo}_plano`, p.plano || ''], [`${tipo}_centro`, p.centro || ''], [`${tipo}_fornecedor`, p.fornecedor_proprio || ''], [`${tipo}_tipo_pagamento`, p.tipo_pagamento_proprio || ''],
        ]));
        const rotulos = Object.fromEntries(Object.entries(depois).flatMap(([tipo, p]) => [
            [`${tipo}_plano`, `${p.rotulo}: plano financeiro`], [`${tipo}_centro`, `${p.rotulo}: centro de custo`],
            [`${tipo}_fornecedor`, `${p.rotulo}: fornecedor`], [`${tipo}_tipo_pagamento`, `${p.rotulo}: tipo de pagamento`],
        ]));
        await auditoria.registrar(req, { ...LOG_PARAM, registroId: conta.id, acao: 'A', antes: plano(antes), depois: plano(depois), rotulos, descricao: conta.apelido });
        res.json({ data: depois, message: 'Parâmetros gravados.' });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao gravar os parâmetros da conta.');
    }
};

// ---------------------------------------------------------------- arquivo e vendas

module.exports.importar = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.processar))) return semPermissao(res, 'importar o relatório do marketplace', PERMISSOES.processar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        if (conta.situacao === 'D') return res.status(409).json({ message: 'Esta conta está inativa: reative-a no cadastro antes de importar.' });
        const b = req.body || {};
        const nome = String(b.nome || '').trim().slice(0, 150);
        if (!/\.(csv|xlsx|xls|txt)$/i.test(nome)) return res.status(422).json({ message: 'Escolha o relatório de liberações em CSV ou XLSX.' });
        const buffer = Buffer.from(String(b.conteudo || ''), 'base64');
        if (!buffer.length) return res.status(422).json({ message: 'O arquivo está vazio.' });
        if (buffer.length > 20 * 1024 * 1024) return res.status(422).json({ message: 'O arquivo passa de 20 MB: exporte um período menor.' });
        const r = await ml.conciliacao.importar(conta, { buffer, nome, usuarioId: req.userId, confirmarOutraConta: b.confirmar_outra_conta === true || b.confirmar_outra_conta === 'S' });
        if (!r.arquivoRepetido) {
            await auditoria.registrar(req, {
                tabela: 'marketplace_arquivo', entidade: 'Relatório do marketplace importado', registroId: r.arquivoId, acao: 'I',
                depois: { conta: `${conta.apelido} (${conta.usuario_externo_id})`, arquivo: nome, periodo: `${r.periodo.inicio || ''} a ${r.periodo.fim || ''}`, movimentos_novos: r.novos, movimentos_substituidos: r.substituidos || 0, conferencia: r.conferencia.confere === false ? 'não fecha' : (r.conferencia.confere ? 'confere' : 'sem saldo') },
                rotulos: { conta: 'Conta', arquivo: 'Arquivo', periodo: 'Período', movimentos_novos: 'Movimentos gravados', movimentos_substituidos: 'Pendentes do período substituídos', conferencia: 'Conferência do saldo' }, descricao: nome,
            });
        }
        const partes = [`${r.novos} movimento(s) gravado(s)`];
        if (r.arquivosSubstituidos) partes.push('registro anterior deste arquivo substituído');
        if (r.substituidos) partes.push(`${r.substituidos} pendente(s) do período substituído(s) pelos deste arquivo`);
        if (r.existentes) partes.push(`${r.existentes} já existiam e ficaram como estavam (conciliados, ignorados ou com lote)`);
        res.status(r.arquivoRepetido ? 200 : 201).json({
            data: r,
            avisos: r.avisos || [],
            message: r.arquivoRepetido ? 'Este arquivo já tinha sido importado: nenhum movimento novo.' : `${partes.join('; ')}.`,
        });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao importar o relatório do marketplace.');
    }
};

module.exports.arquivos = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.acessar))) return semPermissao(res, 'consultar a conciliação marketplace', PERMISSOES.acessar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        const linhas = await baixa.banco.consultar(`SELECT ID AS id, NOME_ARQUIVO AS nome, LAYOUT AS layout, NUMERO_CONTA AS numero_conta,
                DATE_FORMAT(DATA_INICIAL, '%Y-%m-%d') AS data_inicial, DATE_FORMAT(DATA_FINAL, '%Y-%m-%d') AS data_final, SALDO_INICIAL AS saldo_inicial,
                SALDO_FINAL AS saldo_final, SALDO_CALCULADO AS saldo_calculado, CONFERE AS confere, QTD_LINHAS AS linhas, QTD_NOVAS AS novas,
                DATE_FORMAT(IMPORTADO_EM, '%Y-%m-%d %H:%i:%s') AS importado_em
              FROM ${baixa.banco.PRI()}.marketplace_arquivo WHERE CONTA_ID = :c AND FONTE = 'LIBERACAO' ORDER BY ID DESC LIMIT 100`, { c: conta.id });
        res.json({ data: linhas });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao consultar os arquivos importados.');
    }
};

module.exports.vendas = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.acessar))) return semPermissao(res, 'consultar a conciliação marketplace', PERMISSOES.acessar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        const p = periodo(req.query || {});
        const r = await ml.conciliacao.listar(conta, p);
        res.json({ conta, periodo: p, ...r, nomes: await nomesDosCodigos(conta, r.parametros) });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao consultar as vendas do marketplace.');
    }
};

// ---------------------------------------------------------------- gravações

async function logTitulos(req, logs, descricao) {
    for (const l of logs || []) {
        await auditoria.registrar(req, { ...LOG_TITULO.R, registroId: l.codigo, acao: 'A', antes: l.antes, depois: l.depois, descricao,
            rotulos: { data_pagamento: 'Data do pagamento', valor_pago: 'Valor pago', desconto: 'Desconto', acrescimo: 'Acréscimo', caixa: 'Caixa' } });
    }
}

module.exports.baixar = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.processar))) return semPermissao(res, 'baixar as vendas do marketplace', PERMISSOES.processar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        const r = await ml.conciliacao.baixar(conta, { chaves: (req.body || {}).vendas, usuarioId: req.userId });
        await auditoria.registrar(req, {
            ...LOG_LOTE, registroId: r.lote, acao: 'I',
            depois: { conta: `${conta.apelido} (${conta.usuario_externo_id})`, vendas: r.vendas.map((v) => v.numero || v.chave).join(', '), total: r.total, liquido: r.liquido },
            rotulos: { conta: 'Conta', vendas: 'Vendas baixadas', total: 'Total baixado', liquido: 'Líquido na conta' }, descricao: `Baixa de ${r.vendas.length} venda(s)`,
        });
        await logTitulos(req, r.logs, `Baixa pela conciliação marketplace (lote ${r.lote})`);
        res.json({ data: { ...r, logs: undefined }, message: `${r.vendas.length} venda(s) baixada(s) no lote ${r.lote}.` });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao baixar as vendas do marketplace.');
    }
};

module.exports.devolucao = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.processar))) return semPermissao(res, 'conciliar as devoluções do marketplace', PERMISSOES.processar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        const r = await ml.conciliacao.conciliarDevolucao(conta, { chaves: (req.body || {}).vendas, usuarioId: req.userId });
        await auditoria.registrar(req, {
            ...LOG_LOTE, registroId: r.lote, acao: 'I',
            depois: {
                conta: `${conta.apelido} (${conta.usuario_externo_id})`,
                vendas: r.vendas.map((v) => `${v.numero || v.chave}${v.pedido ? ` (pedido ${v.pedido})` : ''}`).join(', '),
                creditos: r.creditos, debitos: r.debitos,
            },
            rotulos: { conta: 'Conta', vendas: 'Devoluções conciliadas', creditos: 'Créditos na conta', debitos: 'Débitos na conta' },
            descricao: `Conciliação de ${r.vendas.length} devolução(ões)`,
        });
        res.json({ data: r, message: `${r.vendas.length} devolução(ões) conciliada(s) no lote ${r.lote}.` });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao conciliar as devoluções do marketplace.');
    }
};

module.exports.avulso = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.processar))) return semPermissao(res, 'lançar os movimentos do marketplace', PERMISSOES.processar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        const b = req.body || {};
        const r = await ml.conciliacao.lancarAvulso(conta, { chaves: b.vendas, dados: b, usuarioId: req.userId });
        await auditoria.registrar(req, {
            ...LOG_LOTE, registroId: r.lote, acao: 'I',
            depois: { conta: `${conta.apelido} (${conta.usuario_externo_id})`, lancamentos: r.vendas.map((v) => `${v.chave}: ${v.valor}`).join('; '), plano: b.plano || '', centro: b.centro || '', fornecedor: b.fornecedor || '' },
            rotulos: { conta: 'Conta', lancamentos: 'Lançamentos avulsos', plano: 'Plano financeiro', centro: 'Centro de custo', fornecedor: 'Fornecedor' },
            descricao: `Lançamento avulso de ${r.vendas.length} movimento(s)`,
        });
        res.json({ data: r, message: `${r.vendas.length} lançamento(s) avulso(s) no lote ${r.lote}.` });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao lançar os movimentos do marketplace.');
    }
};

async function decisao(req, res, fazer, textoLog, mensagem) {
    try {
        if (!(await pode(req, PERMISSOES.processar))) return semPermissao(res, 'decidir as vendas do marketplace', PERMISSOES.processar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        const r = await fazer(conta, req.body || {});
        const lista = r.vendas || [r];
        for (const v of lista) {
            await auditoria.registrar(req, { ...LOG_MOV, registroId: (v.movimentos && v.movimentos[0]) || 0, acao: 'A', antes: null, depois: textoLog(v, req.body || {}), rotulos: { situacao: 'Situação' }, descricao: `Venda ${v.chave}` });
        }
        return res.json({ data: r, message: mensagem(r) });
    } catch (erro) {
        return erroHttp(res, erro, 'Erro ao gravar a decisão sobre a venda.');
    }
}

module.exports.vincular = (req, res) => decisao(req, res,
    async (conta, b) => ml.conciliacao.vincular(conta, { chave: String(b.venda || ''), titulos: b.titulos, usuarioId: req.userId, liberadas: await filiais.permitidas(req) }),
    (v) => ({ titulos_vinculados: v.titulos.join(', ') || '(vínculo removido)' }),
    (r) => (r.titulos.length ? `Venda vinculada a ${r.titulos.length} título(s).` : 'Vínculo removido.'));

module.exports.diferenca = (req, res) => decisao(req, res,
    (conta, b) => ml.conciliacao.aceitarDiferenca(conta, { chave: String(b.venda || ''), aceitar: b.aceitar !== false && b.aceitar !== 'N', usuarioId: req.userId }),
    (v) => ({ diferenca_aceita: v.aceitar ? 'Sim' : 'Não' }),
    (r) => (r.aceitar ? 'Diferença aceita: a venda pode ser baixada.' : 'Diferença desfeita.'));

module.exports.ignorar = (req, res) => decisao(req, res,
    (conta, b) => ml.conciliacao.ignorar(conta, { chaves: b.vendas, motivo: b.motivo, voltar: b.voltar === true, usuarioId: req.userId }),
    (v, b) => (b.voltar === true ? { situacao: 'Pendente' } : { situacao: 'Ignorada', motivo: b.motivo }),
    (r) => `${r.vendas.length} venda(s) atualizada(s).`);

/**
 * Títulos a receber em aberto das empresas da conta (a da conta e as que faturam por ela, só as liberadas ao usuário),
 * para o vínculo manual (modal de busca: texto, offset, limit). Fora de agrupamento e sem venda no cartão (esses são
 * baixados pela conciliação de cartões).
 */
module.exports.titulos = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.processar))) return semPermissao(res, 'vincular as vendas do marketplace', PERMISSOES.processar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        const b = baixa.banco;
        const q = req.query || {};
        const texto = String(q.texto || '').trim();
        const liberadas = await filiais.permitidas(req);
        const empresas = ml.contas.empresasDaConta(conta).filter((n) => !Array.isArray(liberadas) || liberadas.includes(n));
        if (!empresas.length) return res.json({ total: 0, data: [] });
        const repl = { filiais: empresas, limite: Math.min(Number(q.limit) || 20, 100), offset: Math.max(Number(q.offset) || 0, 0) };
        let filtro = '';
        if (texto) {
            repl.texto = `%${texto}%`;
            repl.cod = texto;
            const valor = Number(texto.replace(/\./g, '').replace(',', '.'));
            repl.valor = Number.isFinite(valor) ? valor : -1;
            filtro = ' AND (t.DOCUMENTO LIKE :texto OR p.NOME LIKE :texto OR CAST(t.CODIGO AS CHAR) = :cod OR ABS(t.VALOR - :valor) < 0.005)';
        }
        const base = `FROM ${b.FIN()}.ct_receb t LEFT JOIN ${b.PUB()}.cad_clie p ON p.CODIGO = t.CLIENTE
            WHERE t.FILIAL IN (:filiais) AND IFNULL(t.VALOR_PAGO, 0) <= 0 AND (t.DATA_PGTO IS NULL OR t.DATA_PGTO < '1900-01-01') AND IFNULL(t.AGRUP_DESTINO, 0) = 0
              AND NOT EXISTS (SELECT 1 FROM ${b.FIN()}.contas_cartoes cc WHERE cc.CT_RECEB = t.CODIGO) ${filtro}`; // baixas-somente-leitura
        const [tot] = await b.consultar(`SELECT COUNT(*) AS total ${base}`, repl);
        const data = await b.consultar(`SELECT t.CODIGO AS codigo, TRIM(t.DOCUMENTO) AS documento, t.PARCELA AS parcela, DATE_FORMAT(t.VENCIMENTO, '%Y-%m-%d') AS vencimento,
                (t.VALOR - IFNULL(t.DESCONTO, 0) + IFNULL(t.ACRESCIMO, 0)) AS valor, p.NOME AS cliente, p.CPF AS documento_cliente, t.FILIAL AS filial,
                (SELECT TRIM(e.NOME_REDUZ) FROM ${b.PRI()}.empresas e WHERE e.FILIAL = t.FILIAL LIMIT 1) AS empresa_nome
              ${base} ORDER BY t.VENCIMENTO DESC, t.CODIGO DESC LIMIT :offset, :limite`, repl);
        res.json({ total: Number(tot.total) || 0, data: data.map((x) => ({ ...x, valor: b.r2(x.valor) })) });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao buscar os títulos em aberto.');
    }
};

// ---------------------------------------------------------------- lotes

module.exports.lotes = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.acessar))) return semPermissao(res, 'consultar a conciliação marketplace', PERMISSOES.acessar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        res.json({ data: await ml.conciliacao.lotes(conta) });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao consultar os lotes.');
    }
};

module.exports.lote = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.acessar))) return semPermissao(res, 'consultar a conciliação marketplace', PERMISSOES.acessar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        res.json({ data: await ml.conciliacao.detalheLote(conta, Number(req.params.lote) || 0) });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao consultar o lote.');
    }
};

/** Histórico de uma venda: as decisões (vínculo, diferença, ignorar) e os lotes em que entrou. Exige também a 065.01. */
module.exports.historicoVenda = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.acessar))) return semPermissao(res, 'consultar a conciliação marketplace', PERMISSOES.acessar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        const chave = String(req.params.venda || '').trim();
        const rastro = await ml.conciliacao.rastroDaVenda(conta, chave);
        if (!rastro) return res.status(404).json({ message: 'Venda não encontrada nesta conta.' });
        // O trecho do resumo acha as decisões de antes de o relatório ser importado de novo (os movimentos mudam de código)
        return await logAlteracao.historicoAgrupado(req, res, [
            { tabela: LOG_MOV.tabela, parte: 'Decisão', ids: rastro.movimentos, resumos: [`(Venda ${chave})`] },
            { tabela: LOG_LOTE.tabela, parte: 'Lote', comCodigo: true, ids: rastro.lotes },
        ]);
    } catch (erro) {
        return erroHttp(res, erro, 'Erro ao consultar o histórico da venda.');
    }
};

/** Histórico do lote (baixa, devolução ou avulso e os estornos). Exige também a 065.01. */
module.exports.historicoLote = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.acessar))) return semPermissao(res, 'consultar a conciliação marketplace', PERMISSOES.acessar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        const lote = await ml.conciliacao.lerLote(req.params.lote, null);
        if (!lote || Number(lote.conta) !== Number(conta.id)) return res.status(404).json({ message: 'Lote não encontrado nesta conta.' });
        return await logAlteracao.historicoAgrupado(req, res, [{ tabela: LOG_LOTE.tabela, parte: 'Lote', comCodigo: true, ids: [lote.id] }]);
    } catch (erro) {
        return erroHttp(res, erro, 'Erro ao consultar o histórico do lote.');
    }
};

module.exports.estornar = async function (req, res) {
    try {
        if (!(await pode(req, PERMISSOES.estornar))) return semPermissao(res, 'estornar lotes da conciliação marketplace', PERMISSOES.estornar);
        const conta = await contaDaRota(req, res);
        if (!conta) return null;
        const lote = Number(req.params.lote) || 0;
        const chave = String((req.body || {}).venda || '').trim();
        const r = await ml.conciliacao.estornar(conta, { lote, chave, usuarioId: req.userId });
        await auditoria.registrar(req, {
            ...LOG_LOTE, registroId: lote, acao: 'A', antes: { situacao: 'Processado' },
            depois: { situacao: r.lote_estornado ? 'Estornado' : 'Estornado em parte', vendas_estornadas: r.vendas.map(nomeDaChave).join(', ') },
            rotulos: { situacao: 'Situação', vendas_estornadas: 'Vendas estornadas' }, descricao: chave ? `Estorno da venda ${chave}` : `Estorno do lote ${lote}`,
        });
        await logTitulos(req, r.logs, `Estorno da conciliação marketplace (lote ${lote})`);
        res.json({ data: { ...r, logs: undefined }, message: r.lote_estornado ? `Lote ${lote} estornado.` : `Venda estornada (o lote ${lote} continua com as demais).` });
    } catch (erro) {
        erroHttp(res, erro, 'Erro ao estornar o lote.');
    }
};

module.exports.PERMISSOES = PERMISSOES;
