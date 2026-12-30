const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const db_financeiro = require('../../databases/sq_financeiro');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const servico = require('../../services/financeiro/remessa_pagamento');
const envioApi = require('../../services/financeiro/remessa_pagamento/envio_api');
const filtros = require('./pagamento_remessa_filtros');

/*
 * Financeiro > Pagamentos > Pagamentos por remessa (rota /pagamento_remessa; permissão 1024): remessas de pagamento a
 * fornecedor (arquivo CNAB 240 no Sicredi, API no Sicoob), títulos a enviar, retorno do banco e convênios. Regras em
 * services/financeiro/remessa_pagamento/index.js (e envio_api.js, o canal API). Também: boleto do título (Pagamentos, 115.03) e dados de pagamento do
 * fornecedor (Fornecedores, 002.03).
 */

const PERM = {
	consultar: ['1024.01', 'Consultar (1024.01)', 'consultar os pagamentos por remessa'],
	gerar: ['1024.02', 'Gerar remessa (1024.02)', 'gerar ou descartar remessas de pagamento'],
	liberar: ['1024.03', 'Liberar e baixar o arquivo (1024.03)', 'liberar a remessa e enviá-la ao banco'],
	retorno: ['1024.04', 'Importar retorno (1024.04)', 'importar o retorno ou consultar o banco'],
	cancelar: ['1024.05', 'Cancelar envio ao banco (1024.05)', 'cancelar pagamentos enviados ao banco'],
	convenios: ['1024.06', 'Configurar convênios (1024.06)', 'configurar os convênios de pagamento'],
	relatorios: ['1024.07', 'Relatórios (1024.07)', 'emitir relatórios das remessas'],
	pagarConsultar: ['115.01', 'Consultar (115.01)', 'consultar pagamentos'],
	pagarAlterar: ['115.03', 'Alterar (115.03)', 'alterar o boleto do pagamento'],
	fornecedorAlterar: ['002.03', 'Alterar (002.03)', 'alterar os dados de pagamento do fornecedor'],
};
const CAMINHO = {
	1024: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; 1024 - Pagamentos por remessa',
	115: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral',
	'002': 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; 002 - Fornecedores',
};

async function exigir(req, res, [codigo, funcao, acao]) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO[codigo.split('.')[0]]} &gt; Marcar ${funcao}</small>`,
		permissao: codigo,
	});
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof servico.ErroRemessa) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
	if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
	if (erro && erro.status && erro.message && erro.name === 'ErroBaixa') return res.status(erro.status).json({ message: erro.message });
	const sinal = erro && erro.original && erro.original.sqlState === '45000';
	if (sinal) return res.status(409).json({ message: erro.original.sqlMessage || erro.message });
	console.error(`[Pagamentos por remessa] ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto} agora.` });
}

const idDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const lista = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => Number(x)).filter((x) => x > 0);

const LOG_CONVENIO = {
	tabela: 'pagamento_convenio', entidade: 'Convênio de pagamento',
	rotulos: {
		conta_id: 'Conta movimento', convenio: 'Código do convênio', nsa: 'Último número de arquivo', liberacao: 'Liberação do lote', horario_corte: 'Horário de corte',
		canal: 'Canal', versao_arquivo: 'Versão do layout (arquivo)', versao_lote: 'Versão do layout (lote)', finalidade_ted: 'Finalidade da TED', ativo: 'Situação', tipos: 'Tipos de pagamento',
		ambiente: 'Ambiente', a1_origem: 'Certificado A1', a1_titular: 'Titular do certificado', a1_validade: 'Validade do certificado', possui_client_id: 'client_id informado',
	},
	ignorar: ['id', 'conta_nome', 'filial', 'conta_banco', 'conta_agencia', 'conta_numero', 'banco', 'banco_nome', 'canal_nome', 'tipos_nomes', 'a1_enviado', 'a1_documento', 'ultima_consulta', 'ultima_mensagem'],
};
const LOG_REMESSA = {
	tabela: 'pagamento_remessa', entidade: 'Remessa de pagamento',
	rotulos: { situacao_nome: 'Situação', liberada_por_nome: 'Liberada por', enviada_por_nome: 'Enviada por', observacao: 'Observação' },
	ignorar: ['situacao', 'liberada_em', 'liberada_por', 'enviada_em', 'enviada_por', 'agendados', 'pagos', 'recusados', 'cancelados', 'gerada_por_nome', 'arquivo'],
};
const LOG_BOLETO = {
	tabela: 'ct_pagar', entidade: 'Conta a pagar',
	rotulos: { linha_digitavel: 'Linha digitável do boleto', boleto_valor: 'Valor do boleto', boleto_vencimento: 'Vencimento do boleto', beneficiario_doc: 'CPF/CNPJ do beneficiário', beneficiario_nome: 'Beneficiário do boleto' },
};
const LOG_FORNECEDOR = {
	tabela: 'cad_forn', entidade: 'Fornecedor',
	rotulos: { pix_tipo: 'Tipo da chave PIX', tipo_conta: 'Tipo de conta', documento_titular: 'CPF/CNPJ do titular da conta' },
};
const soBoleto = (t) => (t ? { linha_digitavel: t.linha_digitavel, boleto_valor: t.boleto_valor, boleto_vencimento: t.boleto_vencimento, beneficiario_doc: t.beneficiario_doc, beneficiario_nome: t.beneficiario_nome } : null);
const soFornecedor = (f) => (f ? { pix_tipo: f.pix_tipo, tipo_conta: f.tipo_conta, documento_titular: f.documento_titular } : null);
const convenioLog = (c) => (c ? { ...c, tipos: (c.tipos || []).join(', ') } : null);

// ---------- remessas ----------

exports.filtros = (req, res) => filtros.catalogo(req, res);

/** GET /pagamento_remessa — listagem das remessas (grid, contagem e exportação). */
exports.listar = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.consultar)) return;
		const q = req.query;
		let avancadoSql = '';
		if (q.avancado) {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido: () => true });
			if (compilado.sql) avancadoSql = sqlComValores(compilado, (v) => db_financeiro.escape(v));
		}
		const catalogo = filtros.colunas();
		const pedidas = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : colunasGrid.colunasPadrao(catalogo);
		const extras = pedidas.filter((c) => catalogo[c].sql).map((c) => ({ chave: c, sql: catalogo[c].sql }));
		let ordem = '';
		let direcao = 'desc';
		try {
			const pedida = JSON.parse(q.ordem || '[]')[0];
			if (pedida) { ordem = pedida.campo; direcao = pedida.ordem; }
		} catch (e) { ordem = q.ordem; direcao = q.direcao; }
		const r = await servico.listarRemessas({
			texto: q.texto, situacao: q.situacao, tipo: q.tipo, convenio: q.convenio, gerada_de: q.gerada_de, gerada_ate: q.gerada_ate,
			ids: q.ids ? lista(q.ids) : null, avancadoSql, extras, ordem, direcao,
			offset: q.offset, limit: q.limit === undefined ? 25 : (Number(q.limit) > 0 ? q.limit : 100000), somenteTotal: q.somente_total === '1',
			condicaoFilial: await filiais.condicao(req, 'm.FILIAL'),
		});
		if (q.somente_total === '1') return res.json({ total: r.total });
		res.json({ total: r.total, data: r.linhas });
	} catch (erro) {
		responderErro(res, erro, 'listar as remessas');
	}
};

async function remessaLiberada(req, res, id) {
	const rem = await servico.lerRemessa(id);
	if (!rem || !(await filiais.liberada(req, rem.filial))) {
		res.status(404).json({ message: 'Remessa não encontrada.' });
		return null;
	}
	return rem;
}

/** GET /pagamento_remessa/:id — remessa com os pagamentos. */
exports.ler = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.consultar)) return;
		const rem = await remessaLiberada(req, res, idDe(req.params.id));
		if (!rem) return;
		res.json({ ...rem, itens: await servico.itensDaRemessa(rem.id) });
	} catch (erro) {
		responderErro(res, erro, 'abrir a remessa');
	}
};

// O envio de muitos pagamentos passa do tempo da tela (o banco aceita 1 ou 2 por segundo): depois disso segue sozinho
const ESPERA_ENVIO_MS = 20000;

/** Envia ao banco o que está liberado na remessa (canal API). Erro não desfaz a liberação: volta em `erro`. */
async function enviarAoBanco(req, rem) {
	let fim;
	const espera = new Promise((ok) => { fim = setTimeout(() => ok({ em_andamento: true }), ESPERA_ENVIO_MS); });
	const envio = envioApi.enviarPendentes(rem.convenio_id, { remessa: rem.id, usuario: req.userId, req })
		.then((r) => ({ ...envioApi.contar(r), detalhes: detalhesDoEnvio(r) }))
		.catch((e) => {
			if (!(e instanceof servico.ErroRemessa)) console.error('[Pagamentos por remessa] envio pela API:', e);
			return { erro: e instanceof servico.ErroRemessa ? e.message : 'Não foi possível enviar agora. A rotina tenta de novo em alguns minutos.' };
		});
	const r = await Promise.race([envio, espera]);
	clearTimeout(fim);
	return r;
}
const detalhesDoEnvio = (r) => [...r.recusados, ...r.conferir, ...r.nao_enviados, ...r.erros].slice(0, 50).map((x) => ({ codigo: x.codigo, mensagem: x.mensagem }));

/** POST /pagamento_remessa/gerar — { convenio, codigos?, pagar_hoje? } */
exports.gerar = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.gerar)) return;
		const codigos = req.body.codigos ? lista(req.body.codigos) : null;
		if (!Number(req.body.convenio)) return res.status(422).json({ message: 'Escolha o convênio (conta) da remessa.' });
		const r = await servico.gerar({
			convenio: Number(req.body.convenio), codigos, pagarHoje: req.body.pagar_hoje === true || req.body.pagar_hoje === 'S',
			usuario: req.userId, condicaoFilial: await filiais.condicao(req, 'p.FILIAL'),
		});
		if (!r.remessa) return res.status(422).json({ message: 'Nenhum título pronto para enviar neste convênio.' });
		await auditoria.registrar(req, { ...LOG_REMESSA, registroId: r.remessa.id, acao: 'I', depois: r.remessa, descricao: `${r.remessa.nome_arquivo}, ${r.remessa.qtd} pagamento(s)` });
		// Convênio da API que libera ao gerar: segue direto para o banco
		if (r.remessa.canal_api && r.remessa.situacao === 'L') r.envio = await enviarAoBanco(req, { id: r.remessa.id, convenio_id: Number(req.body.convenio) });
		res.status(201).json(r);
	} catch (erro) {
		responderErro(res, erro, 'gerar a remessa');
	}
};

/** POST /pagamento_remessa/:id/liberar */
exports.liberar = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.liberar)) return;
		if (!await remessaLiberada(req, res, idDe(req.params.id))) return;
		const r = await servico.liberar(idDe(req.params.id), req.userId);
		await auditoria.registrar(req, { ...LOG_REMESSA, registroId: r.depois.id, acao: 'A', antes: r.antes, depois: r.depois, descricao: r.depois.nome_arquivo });
		if (!r.depois.canal_api) return res.json(r.depois);
		const envio = await enviarAoBanco(req, r.depois);
		res.json({ ...await servico.lerRemessa(r.depois.id), envio });
	} catch (erro) {
		responderErro(res, erro, 'liberar a remessa');
	}
};

/** POST /pagamento_remessa/:id/enviar — canal API: envia agora o que está liberado e ainda não foi (o banco estava fora, por exemplo). */
exports.enviar = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.liberar)) return;
		const rem = await remessaLiberada(req, res, idDe(req.params.id));
		if (!rem) return;
		if (!rem.canal_api) return res.status(409).json({ message: 'Esta remessa vai por arquivo: baixe o arquivo e envie pelo banco.' });
		if (!['L', 'E', 'R'].includes(rem.situacao)) return res.status(409).json({ message: `A remessa está "${rem.situacao_nome}": libere o lote antes de enviar.` });
		const envio = await enviarAoBanco(req, rem);
		const depois = await servico.lerRemessa(rem.id);
		await auditoria.registrar(req, { ...LOG_REMESSA, registroId: rem.id, acao: 'A', antes: rem, depois, descricao: `${rem.nome_arquivo} enviada pela API do banco` });
		res.json({ ...depois, envio });
	} catch (erro) {
		responderErro(res, erro, 'enviar a remessa ao banco');
	}
};

/** POST /pagamento_remessa/:id/consultar — canal API: pergunta ao banco a situação dos pagamentos da remessa. */
exports.consultar = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.retorno)) return;
		const rem = await remessaLiberada(req, res, idDe(req.params.id));
		if (!rem) return;
		if (!rem.canal_api) return res.status(409).json({ message: 'Esta remessa vai por arquivo: importe o retorno do banco.' });
		req.origemAuditoria = 'API BANCO';
		const r = await envioApi.consultar(rem.convenio_id, { remessa: rem.id, forcar: true, req });
		res.json({ ...await servico.lerRemessa(rem.id), consulta: { ...envioApi.contar(r), detalhes: detalhesDoEnvio(r) } });
	} catch (erro) {
		responderErro(res, erro, 'consultar o banco');
	}
};

/** POST /pagamento_remessa/item/:id/conferir — { pago: 'S'|'N', data? }: pagamento sem resposta do banco, conferido no extrato. */
exports.conferir = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.retorno)) return;
		const pago = req.body && req.body.pago;
		if (!['S', 'N'].includes(pago)) return res.status(422).json({ message: 'Informe se o pagamento saiu ou não na conta.' });
		const [remessa] = await servico.remessaDoItem(idDe(req.params.id));
		if (!remessa) return res.status(404).json({ message: 'Pagamento não encontrado.' });
		if (!await remessaLiberada(req, res, remessa)) return;
		const { item, resumo } = await envioApi.resolver(idDe(req.params.id), { pago: pago === 'S', data: req.body.data });
		await auditoria.registrar(req, {
			...LOG_REMESSA, registroId: item.remessa, acao: 'A', antes: { situacao_nome: 'Conferir no banco' }, depois: { situacao_nome: pago === 'S' ? 'Pago (conferido no extrato)' : 'Não pago (conferido no extrato)' },
			descricao: `título ${item.codigo}, conferido no extrato`,
		});
		for (const f of resumo.baixas) await auditarBaixa(req, f, 'baixa de pagamento conferido no extrato');
		res.json({ ok: true, codigo: item.codigo });
	} catch (erro) {
		responderErro(res, erro, 'gravar a conferência');
	}
};

const auditarBaixa = (req, f, descricao) => auditoria.registrar(req, {
	tabela: 'ct_pagar', entidade: 'Conta a pagar', registroId: f.codigo, acao: 'A', antes: f.antes, depois: f.depois,
	rotulos: { data_pagamento: 'Data de pagamento', valor_pago: 'Valor pago', juros: 'Juros', desconto: 'Desconto' }, descricao,
});

/** POST /pagamento_remessa/convenios/:id/testar — autentica nas APIs do banco, sem movimentar nada. */
exports.testarConvenio = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.convenios)) return;
		res.json(await envioApi.testar(idDe(req.params.id)));
	} catch (erro) {
		responderErro(res, erro, 'testar a conexão com o banco');
	}
};

/** GET /pagamento_remessa/:id/arquivo — o arquivo .REM (a primeira baixa marca a remessa como enviada). */
exports.arquivo = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.liberar)) return;
		if (!await remessaLiberada(req, res, idDe(req.params.id))) return;
		const r = await servico.arquivo(idDe(req.params.id), req.userId);
		if (r.primeira) {
			const depois = await servico.lerRemessa(r.remessa.id);
			await auditoria.registrar(req, { ...LOG_REMESSA, registroId: r.remessa.id, acao: 'A', antes: r.remessa, depois, descricao: `${r.nome} baixado para envio ao banco` });
		}
		if (req.query.formato === 'json') return res.json({ nome: r.nome, conteudo: r.conteudo });
		res.setHeader('Content-Type', 'text/plain; charset=us-ascii');
		res.setHeader('Content-Disposition', `attachment; filename="${r.nome}"`);
		res.send(Buffer.from(r.conteudo, 'latin1'));
	} catch (erro) {
		responderErro(res, erro, 'baixar o arquivo da remessa');
	}
};

/** POST /pagamento_remessa/:id/descartar — { motivo? } */
exports.descartar = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.gerar)) return;
		if (!await remessaLiberada(req, res, idDe(req.params.id))) return;
		const r = await servico.descartar(idDe(req.params.id), req.userId, req.body && req.body.motivo);
		await auditoria.registrar(req, { ...LOG_REMESSA, registroId: r.depois.id, acao: 'A', antes: r.antes, depois: r.depois, descricao: `${r.depois.nome_arquivo} descartada` });
		res.json(r);
	} catch (erro) {
		responderErro(res, erro, 'descartar a remessa');
	}
};

/**
 * POST /pagamento_remessa/cancelar — { codigos: [títulos] }: no canal por arquivo, gera a remessa de cancelamento; no
 * canal API, cancela na hora (na fila ou agendado no banco). Devolve { remessas, titulos, ja_pedidos, cancelados, erros_api }.
 */
exports.cancelar = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.cancelar)) return;
		const codigos = lista(req.body.codigos);
		if (!codigos.length) return res.status(422).json({ message: 'Escolha os títulos cujo pagamento será cancelado no banco.' });
		const condicaoFilial = await filiais.condicao(req, 'p.FILIAL');
		const situacoes = await servico.canaisDosTitulos(codigos);
		const daApi = codigos.filter((c) => situacoes.get(c) === 'API');
		const doArquivo = codigos.filter((c) => situacoes.get(c) !== 'API');
		const r = doArquivo.length ? await servico.cancelarEnvio({ codigos: doArquivo, usuario: req.userId, condicaoFilial }) : { remessas: [], titulos: [], ja_pedidos: [] };
		if (daApi.length) {
			const feito = await envioApi.cancelar({ codigos: daApi, condicaoFilial });
			const vistos = new Set([...feito.cancelados, ...feito.erros.map((e) => e.codigo)].map(Number));
			for (const c of daApi) if (!vistos.has(c)) feito.erros.push({ codigo: c, mensagem: 'Está em remessa que ainda aguarda liberação (descarte a remessa) ou não está mais em andamento no banco.' });
			for (const c of feito.cancelados) await auditoria.registrar(req, { tabela: 'ct_pagar', entidade: 'Conta a pagar', registroId: c, acao: 'A', antes: { envio: 'Enviado ao banco' }, depois: { envio: 'Envio cancelado' }, rotulos: { envio: 'Pagamento pelo banco' }, descricao: 'envio ao banco cancelado' });
			if (!feito.cancelados.length && !r.remessas.length) {
				const erros = feito.erros.map((e) => `Título ${e.codigo}: ${e.mensagem}`);
				return res.status(409).json({ message: `Nada foi cancelado.<br>${erros.join('<br>')}`, erros });
			}
			Object.assign(r, { cancelados: feito.cancelados, erros_api: feito.erros });
		}
		for (const rem of r.remessas) await auditoria.registrar(req, { ...LOG_REMESSA, registroId: rem.id, acao: 'I', depois: rem, descricao: `${rem.nome_arquivo}: cancelamento de ${rem.qtd} pagamento(s)` });
		res.status(201).json(r);
	} catch (erro) {
		responderErro(res, erro, 'cancelar os pagamentos');
	}
};

/** POST /pagamento_remessa/retorno — { conteudo, nome } (texto do arquivo .RET) */
exports.retorno = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.retorno)) return;
		const r = await servico.importarRetorno({ conteudo: req.body.conteudo, nome: req.body.nome, usuario: req.userId });
		req.origemAuditoria = 'RETORNO BANCO';
		for (const f of r.baixas) {
			await auditarBaixa(req, f, 'baixa pelo retorno do banco');
		}
		const { baixas, ...resto } = r;
		res.json(resto);
	} catch (erro) {
		responderErro(res, erro, 'importar o retorno');
	}
};

exports.retornos = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.consultar)) return;
		res.json(await servico.listarRetornos({ convenio: req.query.convenio, limit: req.query.limit }));
	} catch (erro) {
		responderErro(res, erro, 'listar os retornos');
	}
};

/** POST /pagamento_remessa/rotina — roda agora a rotina diária (gerar, cancelamentos e avisos). */
exports.rotina = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.gerar)) return;
		const r = await servico.rotinaDiaria({ usuario: req.userId, condicaoFilial: await filiais.condicao(req, 'p.FILIAL') });
		for (const g of r.geradas || []) {
			await auditoria.registrar(req, { ...LOG_REMESSA, registroId: g.id, acao: 'I', depois: g, descricao: `${g.nome_arquivo}, ${g.qtd} pagamento(s) (rotina rodada pela tela)` });
		}
		res.json(r);
	} catch (erro) {
		responderErro(res, erro, 'rodar a rotina de remessas');
	}
};

// ---------- títulos ----------

/** GET /pagamento_remessa/titulos — títulos dos tipos ligados aos convênios, com forma, data e pendências. */
exports.titulos = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.consultar)) return;
		const q = req.query;
		const linhas = await servico.titulos({
			convenio: q.convenio, situacao: q.situacao || 'enviar', texto: q.texto, vencimento_de: q.vencimento_de, vencimento_ate: q.vencimento_ate,
			codigos: q.codigos ? lista(q.codigos) : null, condicaoFilial: await filiais.condicao(req, 'p.FILIAL'),
		});
		const resumo = {
			total: linhas.length, prontos: linhas.filter((x) => x.pronto && ['NE', 'ER', 'CA'].includes(x.situacao)).length,
			pendentes: linhas.filter((x) => !x.pronto).length, valor: linhas.reduce((s, x) => s + (x.valor || 0), 0),
		};
		const offset = Math.max(Number(q.offset) || 0, 0);
		const limit = Number(q.limit) > 0 ? Number(q.limit) : linhas.length;
		res.json({ total: linhas.length, resumo, data: linhas.slice(offset, offset + limit).map(servico.semInterno) });
	} catch (erro) {
		responderErro(res, erro, 'listar os títulos');
	}
};

/** GET /pagamento_remessa/situacoes?codigos=1,2 — situação no banco (selo da listagem de Pagamentos). */
exports.situacoes = async (req, res) => {
	try {
		res.json(await servico.situacoes(lista(req.query.codigos)));
	} catch (erro) {
		responderErro(res, erro, 'consultar a situação dos pagamentos');
	}
};

async function tituloLiberado(req, res, codigo) {
	const t = await servico.lerTitulo(codigo);
	if (!t || !(await filiais.liberada(req, t.filial))) {
		res.status(404).json({ message: 'Título a pagar não encontrado.' });
		return null;
	}
	return t;
}

/** GET /pagamento_remessa/titulo/:id — boleto, situação no banco e envios do título. */
exports.titulo = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.pagarConsultar)) return;
		const t = await tituloLiberado(req, res, idDe(req.params.id));
		if (!t) return;
		res.json({ ...t, envios: await servico.historicoTitulo(t.codigo) });
	} catch (erro) {
		responderErro(res, erro, 'consultar o título');
	}
};

/** PUT /pagamento_remessa/titulo/:id/boleto — { linha (linha digitável ou código de barras; vazio limpa), beneficiario_doc?, beneficiario_nome? } */
exports.salvarBoleto = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.pagarAlterar)) return;
		const t = await tituloLiberado(req, res, idDe(req.params.id));
		if (!t) return;
		const r = await servico.salvarBoleto(t.codigo, req.body || {}, req.userId);
		await auditoria.registrar(req, { ...LOG_BOLETO, registroId: t.codigo, acao: 'A', antes: soBoleto(r.antes), depois: soBoleto(r.depois), descricao: 'boleto do pagamento' });
		res.json({ ...r.depois, avisos: r.avisos });
	} catch (erro) {
		responderErro(res, erro, 'gravar o boleto');
	}
};

// ---------- fornecedor ----------

exports.fornecedor = async (req, res) => {
	try {
		const f = await servico.lerDadosFornecedor(idDe(req.params.id));
		if (!f) return res.status(404).json({ message: 'Fornecedor não encontrado.' });
		res.json(f);
	} catch (erro) {
		responderErro(res, erro, 'consultar os dados de pagamento');
	}
};

/** PUT /pagamento_remessa/fornecedor/:id — { pix_tipo, tipo_conta, documento_titular, chave_pix? (só para conferir) } */
exports.salvarFornecedor = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.fornecedorAlterar)) return;
		const r = await servico.salvarDadosFornecedor(idDe(req.params.id), req.body || {}, req.userId);
		await auditoria.registrar(req, { ...LOG_FORNECEDOR, registroId: idDe(req.params.id), acao: 'A', antes: soFornecedor(r.antes), depois: soFornecedor(r.depois), descricao: 'dados de pagamento' });
		res.json(r.depois);
	} catch (erro) {
		responderErro(res, erro, 'gravar os dados de pagamento');
	}
};

// ---------- convênios e feriados ----------

exports.convenios = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.consultar)) return;
		res.json(await servico.listarConvenios());
	} catch (erro) {
		responderErro(res, erro, 'listar os convênios');
	}
};

exports.salvarConvenio = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.convenios)) return;
		const id = req.params.id ? idDe(req.params.id) : 0;
		const r = await servico.salvarConvenio({ ...req.body, id }, req.userId);
		await auditoria.registrar(req, { ...LOG_CONVENIO, registroId: r.id, acao: id ? 'A' : 'I', antes: convenioLog(r.antes), depois: convenioLog(r.depois), descricao: [r.depois.conta_nome, r.client_id_trocado && 'client_id trocado', r.a1_trocado && 'certificado trocado'].filter(Boolean).join(', ') });
		res.status(id ? 200 : 201).json(r.depois);
	} catch (erro) {
		responderErro(res, erro, 'gravar o convênio');
	}
};

exports.excluirConvenio = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.convenios)) return;
		const c = await servico.excluirConvenio(idDe(req.params.id));
		await auditoria.registrar(req, { ...LOG_CONVENIO, registroId: c.id, acao: 'E', antes: convenioLog(c), descricao: c.conta_nome });
		res.json({ ok: true });
	} catch (erro) {
		responderErro(res, erro, 'excluir o convênio');
	}
};

exports.feriados = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.consultar)) return;
		res.json(await servico.listarFeriados());
	} catch (erro) {
		responderErro(res, erro, 'listar os feriados');
	}
};

exports.salvarFeriado = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.convenios)) return;
		const id = await servico.salvarFeriado({ ...req.body, id: req.params.id ? idDe(req.params.id) : 0 });
		await auditoria.registrar(req, { tabela: 'feriado_bancario', entidade: 'Feriado bancário', registroId: id, acao: req.params.id ? 'A' : 'I', depois: req.body, rotulos: { data: 'Data', descricao: 'Descrição', filial: 'Empresa' } });
		res.json({ id });
	} catch (erro) {
		responderErro(res, erro, 'gravar o feriado');
	}
};

exports.excluirFeriado = async (req, res) => {
	try {
		if (!await exigir(req, res, PERM.convenios)) return;
		await servico.excluirFeriado(idDe(req.params.id));
		await auditoria.registrar(req, { tabela: 'feriado_bancario', entidade: 'Feriado bancário', registroId: idDe(req.params.id), acao: 'E' });
		res.json({ ok: true });
	} catch (erro) {
		responderErro(res, erro, 'excluir o feriado');
	}
};
