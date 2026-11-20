const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const bancoEmpresa = require('../../utils/banco_empresa');
const { empresaDoLogin } = require('../../utils/parametros_cliente');
const regras = require('../../services/geral/veiculo/regras');

/*
 * "Mais ações" de Cadastros > Veículos: as ações do menu de contexto da consulta de veículos do SAX desktop
 * (VENDAS/VEICULOS.pas, PopupMenu1), na linha da listagem e na prévia.
 *
 *   Histórico         GET/POST /veiculos/:id/observacoes, DELETE /veiculos/:id/observacoes/:obs, GET /veiculos/:id/contratos
 *                     (HistoricoVeicular.pas: leituras de km/horímetro com data, contrato e observação — publico.obs_vei)
 *   Ordem de serviço  GET/POST /veiculos/:id/ordens_servico, GET/PUT /veiculos/:id/ordens_servico/:os
 *                     (ordemServico.pas + CadOrdemServicoEquipamentos.pas — publico.ordem_servico e ordem_servico_item)
 *
 * Permissões (006 - Veículos): consultar o histórico 006.06; registrar no histórico e incluir/alterar ordens de serviço
 * 006.03 (Alterar); excluir do histórico 006.07; consultar as ordens 006.01. O desktop pede a 001.19 (Clientes > Inserir
 * observações) para registrar no histórico e não confere permissão nas ordens de serviço.
 * Empresas (filiais): as ordens de serviço e o histórico não pertencem a uma empresa; o contrato do histórico (orçamento
 * do tipo contrato, cad_orca) sim — só aparecem e só podem ser escolhidos os das empresas liberadas ao usuário.
 * Regras puras em services/geral/veiculo/regras.js; levantamento em docs/veiculos/01_levantamento.md.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (banco, sql, replacements, transaction) => banco.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Veículos &gt; 006 - Cadastro';
const PERMISSOES = {
	consultar: ['006.01', 'consultar veículos', 'Consultar (006.01)'],
	alterar: ['006.03', 'registrar no histórico e lançar ordens de serviço de veículos', 'Alterar (006.03)'],
	historico: ['006.06', 'consultar o histórico (observações) de veículos', 'Consultar observações (006.06)'],
	excluirHistorico: ['006.07', 'excluir registros do histórico de veículos', 'Excluir observações (006.07)'],
};

/** Confere a permissão; sem ela responde 403 com o caminho e devolve false. */
async function exigir(req, res, chave) {
	const [codigo, acao, funcao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao}</small>` });
	return false;
}

function hoje() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return { data: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, hora: `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` };
}

const codigoDe = (valor) => Number(helper.verificarDecodificarPk(valor)) || 0;

function falha(res, erro, mensagem) {
	console.error(mensagem, erro);
	res.status(500).json({ message: `${mensagem} Tente novamente; se continuar, avise o suporte.` });
}

async function veiculo(codigo, transaction) {
	const [v] = await consultar(publico, `SELECT CODIGO, TRIM(PLACA) PLACA, CONTROLA_MANUTENCAO, ULT_ATENDIMENTO, ULT_KM, ULT_REVISAO, ULT_KM_REV,
		ULTIMO_HORIMETRO, DATA_ULTIMO_HORIMETRO, ULTIMO_HORIMETRO_REVISAO, DATA_ULTIMO_HORIMETRO_REVISAO
		FROM cad_veic WHERE CODIGO = :codigo${transaction ? ' FOR UPDATE' : ''}`, { codigo }, transaction);
	return v || null;
}

/** Dados do veículo que as janelas mostram (placa, controle e as leituras atuais). */
function cabecalho(v) {
	const controla = v.CONTROLA_MANUTENCAO || 'QUILOMETROS';
	const atual = regras.leituraAtual(v, controla);
	const revisao = regras.revisaoAtual(v, controla);
	return {
		codigo: helper.verificarCodificarPk(v.CODIGO), placa: v.PLACA, controla, unidade: regras.unidade(controla),
		ultima_leitura: { data: atual.data || null, contador: atual.contador },
		ultima_revisao: { data: revisao.data || null, contador: revisao.contador },
	};
}

/* ------------------------------------------------------------------ Histórico (obs_vei) */

/** Contratos (orçamentos do tipo 4) vigentes na data com produto vinculado ao veículo, das empresas liberadas. */
async function contratosVigentes(req, codigo, data) {
	const cond = await filiais.condicao(req, 'o.FILIAL');
	return consultar(principal, `SELECT DISTINCT o.CODIGO codigo, o.FILIAL filial, TRIM(c.NOME) cliente, o.INICIO_VIGENCIA inicio, o.FIM_VIGENCIA fim
		FROM cad_orca o
		JOIN pro_orca po ON po.ORCAMENTO = o.CODIGO
		JOIN ${P()}_publico.cad_prod p ON p.CODIGO = po.PRODUTO
		LEFT JOIN ${P()}_publico.cad_clie c ON c.CODIGO = o.CLIENTE
		WHERE p.VEICULO_ID = :codigo AND o.TIPO = '4' AND :data BETWEEN o.INICIO_VIGENCIA AND o.FIM_VIGENCIA${cond}
		ORDER BY o.FIM_VIGENCIA DESC, o.CODIGO DESC`, { codigo, data });
}

/** GET /veiculos/:id/contratos?data=AAAA-MM-DD — contratos para o registro do histórico (padrão: hoje). */
module.exports.contratos = async function (req, res) {
	if (!(await exigir(req, res, 'historico'))) return;
	try {
		const codigo = codigoDe(req.params.id);
		if (!(await veiculo(codigo))) return res.status(404).json({ message: 'Veículo não encontrado.' });
		const data = regras.dataIso(req.query.data) || hoje().data;
		const lista = await contratosVigentes(req, codigo, data).catch((e) => (/ER_BAD_FIELD_ERROR|ER_NO_SUCH_TABLE/.test(e && e.original && e.original.code) ? [] : Promise.reject(e)));
		res.json({ data: lista.map((c) => ({ codigo: c.codigo, cliente: c.cliente || '', inicio: regras.dataIso(c.inicio) || null, fim: regras.dataIso(c.fim) || null })) });
	} catch (erro) {
		falha(res, erro, 'Não foi possível consultar os contratos do veículo.');
	}
};

/**
 * GET /veiculos/:id/observacoes — histórico do veículo (mais recentes primeiro), com a leitura (data e km/horímetro,
 * anterior e informada), o contrato e quem registrou. limit/offset opcionais (sem limit, todos: o formulário usa assim).
 */
module.exports.observacoes = async function (req, res) {
	if (!(await exigir(req, res, 'historico'))) return;
	try {
		const codigo = codigoDe(req.params.id);
		const v = await veiculo(codigo);
		if (!v) return res.status(404).json({ message: 'Veículo não encontrado.' });
		const limit = parseInt(req.query.limit, 10) > 0 ? Math.min(parseInt(req.query.limit, 10), 200) : null;
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const [[tot], linhas] = await Promise.all([
			consultar(publico, 'SELECT COUNT(*) total FROM obs_vei WHERE VEICULO = :codigo', { codigo }),
			consultar(publico, `SELECT o.CODIGO codigo, o.OBSERVACAO observacao, DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') data, TIME_FORMAT(o.HORA_CADASTRO, '%H:%i') hora,
				o.DATA_DADOS data_dados, o.CONTADOR_VEICULO_ANT contador_anterior, o.CONTADOR_VEICULO contador, o.CONTRATO_ID contrato_id,
				o.USUARIO usuario_id, TRIM(u.APELIDO) usuario
				FROM obs_vei o LEFT JOIN cad_vend u ON u.CODIGO = o.USUARIO
				WHERE o.VEICULO = :codigo
				ORDER BY o.DATA_CADASTRO DESC, o.HORA_CADASTRO DESC, o.CODIGO DESC${limit ? ' LIMIT :limit OFFSET :offset' : ''}`, { codigo, limit, offset }),
		]);
		// Contratos: o cliente só aparece quando a empresa do contrato está liberada ao usuário
		const ids = [...new Set(linhas.map((l) => Number(l.contrato_id)).filter((c) => c > 0))];
		const contratos = ids.length ? await consultar(principal, `SELECT o.CODIGO codigo, o.FILIAL filial, TRIM(c.NOME) cliente FROM cad_orca o
			LEFT JOIN ${P()}_publico.cad_clie c ON c.CODIGO = o.CLIENTE WHERE o.CODIGO IN (:ids)`, { ids }) : [];
		const mapa = new Map();
		for (const c of contratos) mapa.set(Number(c.codigo), (await filiais.liberada(req, c.filial)) ? `${c.codigo} - ${c.cliente || ''}`.trim() : `${c.codigo} (empresa não liberada)`);
		res.json({
			veiculo: cabecalho(v),
			total: Number(tot.total) || 0,
			data: linhas.map((l) => ({
				...l, usuario: l.usuario || '', data_dados: regras.dataIso(l.data_dados) || null,
				contador_anterior: Number(l.contador_anterior) || 0, contador: Number(l.contador) || 0,
				contrato_id: Number(l.contrato_id) || 0, contrato: Number(l.contrato_id) > 0 ? (mapa.get(Number(l.contrato_id)) || String(l.contrato_id)) : '',
			})),
		});
	} catch (erro) {
		falha(res, erro, 'Não foi possível consultar o histórico do veículo.');
	}
};

/**
 * POST /veiculos/:id/observacoes { data, contador, contrato_id, observacao } — registro no histórico. A leitura maior
 * que a do cadastro atualiza o último atendimento do veículo, como no desktop.
 */
module.exports.incluirObservacao = async function (req, res) {
	if (!(await exigir(req, res, 'alterar'))) return;
	const codigo = codigoDe(req.params.id);
	const agora = hoje();
	let t;
	try {
		t = await publico.transaction();
		const v = await veiculo(codigo, t);
		if (!v) { await t.rollback(); return res.status(404).json({ message: 'Veículo não encontrado.' }); }
		const controla = v.CONTROLA_MANUTENCAO || 'QUILOMETROS';
		const atual = regras.leituraAtual(v, controla);
		const corpo = req.body || {};
		const { dados, problemas } = regras.conferirLeitura(corpo, { atual, controla, hoje: agora.data });
		if (dados.contrato_id && !problemas.length) {
			const validos = await contratosVigentes(req, codigo, dados.data || agora.data);
			if (!validos.some((c) => Number(c.codigo) === dados.contrato_id)) problemas.push('Contrato não encontrado entre os vigentes na data com produto deste veículo (ou de empresa não liberada)');
		}
		if (problemas.length) { await t.rollback(); return res.status(422).json({ message: problemas.join('; '), erros: problemas }); }

		const [id] = await executar(`INSERT INTO obs_vei (VEICULO, DATA_CADASTRO, HORA_CADASTRO, USUARIO, OBSERVACAO, DATA_DADOS, CONTADOR_VEICULO_ANT, CONTADOR_VEICULO, CONTRATO_ID)
			VALUES (:codigo, :data, :hora, :usuario, :observacao, :dataDados, :anterior, :contador, :contrato)`, {
			codigo, data: agora.data, hora: agora.hora, usuario: parseInt(req.userId, 10) || 0, observacao: dados.observacao,
			dataDados: dados.data || regras.DATA_VAZIA, anterior: atual.contador, contador: dados.contador, contrato: dados.contrato_id,
		}, t);
		if (dados.atualizar) {
			const colunas = regras.colunasLeitura(controla, dados.atualizar);
			await executar(`UPDATE cad_veic SET ${Object.keys(colunas).map((c) => `${c} = :${c}`).join(', ')} WHERE CODIGO = :codigo`, { ...colunas, codigo }, t);
		}
		await t.commit();

		const leitura = dados.data && dados.contador ? `${regras.formatarContador(dados.contador, controla)} em ${regras.dataBr(dados.data)}` : '';
		await auditoria.registrar(req, {
			tabela: 'cad_veic', entidade: 'Veículo', registroId: codigo, acao: 'A', descricao: v.PLACA,
			antes: { historico_leitura: '', historico_observacao: '', ultima_leitura: dados.atualizar ? regras.formatarContador(atual.contador, controla) : '' },
			depois: { historico_leitura: leitura, historico_observacao: dados.observacao, ultima_leitura: dados.atualizar ? regras.formatarContador(dados.contador, controla) : '' },
			rotulos: { historico_leitura: 'Histórico: leitura registrada', historico_observacao: 'Histórico: observação incluída', ultima_leitura: `Último atendimento (${regras.nomeContador(controla)})` },
		});
		res.json({ codigo: id, observacao: dados.observacao, data: agora.data, hora: agora.hora.slice(0, 5), atualizou: !!dados.atualizar });
	} catch (erro) {
		if (t && !t.finished) await t.rollback().catch(() => {});
		falha(res, erro, 'Não foi possível registrar no histórico do veículo.');
	}
};

/** DELETE /veiculos/:id/observacoes/:obs — exclui um registro do histórico (não desfaz a leitura do cadastro, como no desktop). */
module.exports.excluirObservacao = async function (req, res) {
	if (!(await exigir(req, res, 'excluirHistorico'))) return;
	try {
		const codigo = codigoDe(req.params.id);
		const [obs] = await consultar(publico, `SELECT o.CODIGO codigo, o.OBSERVACAO observacao, o.DATA_DADOS data_dados, o.CONTADOR_VEICULO contador, TRIM(v.PLACA) placa, v.CONTROLA_MANUTENCAO controla
			FROM obs_vei o JOIN cad_veic v ON v.CODIGO = o.VEICULO WHERE o.CODIGO = :obs AND o.VEICULO = :codigo`, { obs: Number(req.params.obs) || 0, codigo });
		if (!obs) return res.status(404).json({ message: 'Registro do histórico não encontrado.' });
		await executar('DELETE FROM obs_vei WHERE CODIGO = :obs', { obs: obs.codigo });
		const data = regras.dataIso(obs.data_dados);
		const leitura = data && Number(obs.contador) ? `${regras.formatarContador(obs.contador, obs.controla)} em ${regras.dataBr(data)}` : '';
		await auditoria.registrar(req, {
			tabela: 'cad_veic', entidade: 'Veículo', registroId: codigo, acao: 'A', descricao: obs.placa,
			antes: { historico_excluido: [leitura, String(obs.observacao || '').trim()].filter(Boolean).join(' · ') || `registro ${obs.codigo}` },
			depois: { historico_excluido: '' },
			rotulos: { historico_excluido: 'Histórico: registro excluído' },
		});
		res.json({ message: 'Registro excluído do histórico.' });
	} catch (erro) {
		falha(res, erro, 'Não foi possível excluir o registro do histórico.');
	}
};

/* ------------------------------------------------------------------ Ordens de serviço */

/** Casas da quantidade dos itens: DECIMAL_PROD_QTDE_COMPRAS da empresa do login (até 2: QUANTIDADE é FLOAT(10,2)). */
async function casasQuantidade() {
	const e = await empresaDoLogin().catch(() => null);
	const v = e && e.DECIMAL_PROD_QTDE_COMPRAS;
	return v === null || v === undefined || v === '' ? 2 : Math.min(Math.max(parseInt(v, 10) || 0, 0), 2);
}

async function itensDasOrdens(ids) {
	if (!ids.length) return [];
	// Itens montados à parte: as tabelas têm collations diferentes
	const itens = await consultar(publico, `SELECT ID id, ORDEM_SERVICO_ID os, PRODUTO_ID produto_id, SERVICO_ID servico_id, MECANICO_ID mecanico_id, FORNECEDOR_ID fornecedor_id,
		QUANTIDADE quantidade, OBSERVACOES_ITEM observacao FROM ordem_servico_item WHERE ORDEM_SERVICO_ID IN (:ids) ORDER BY ID`, { ids });
	const lista = (campo) => [...new Set(itens.map((i) => Number(i[campo])).filter((c) => c > 0))];
	const [prods, servs, mecs, forns] = await Promise.all([
		lista('produto_id').length ? consultar(publico, 'SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM cad_prod WHERE CODIGO IN (:c)', { c: lista('produto_id') }) : [],
		lista('servico_id').length ? consultar(publico, 'SELECT CODIGO codigo, TRIM(APLICACAO) descricao FROM cad_serv WHERE CODIGO IN (:c)', { c: lista('servico_id') }) : [],
		lista('mecanico_id').length ? consultar(publico, 'SELECT CODIGO codigo, TRIM(COALESCE(NULLIF(TRIM(NOME), \'\'), APELIDO)) nome FROM cad_vend WHERE CODIGO IN (:c)', { c: lista('mecanico_id') }) : [],
		lista('fornecedor_id').length ? consultar(publico, 'SELECT CODIGO codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), \'\'), RAZAO_SOCIAL)) nome FROM cad_forn WHERE CODIGO IN (:c)', { c: lista('fornecedor_id') }) : [],
	]);
	const mapa = (l) => new Map(l.map((x) => [Number(x.codigo), x]));
	const [p, s, m, f] = [mapa(prods), mapa(servs), mapa(mecs), mapa(forns)];
	return itens.map((i) => ({
		...i, quantidade: Number(i.quantidade) || 0, observacao: String(i.observacao || '').trim(),
		produto: i.produto_id > 0 ? (p.get(Number(i.produto_id)) || { codigo: i.produto_id, descricao: '' }) : null,
		servico: i.servico_id > 0 ? (s.get(Number(i.servico_id)) || { codigo: i.servico_id, descricao: '' }) : null,
		mecanico: i.mecanico_id > 0 ? (m.get(Number(i.mecanico_id)) || { codigo: i.mecanico_id, nome: '' }) : null,
		fornecedor: i.fornecedor_id > 0 ? (f.get(Number(i.fornecedor_id)) || { codigo: i.fornecedor_id, nome: '' }) : null,
	}));
}

function paraTela(os, itens) {
	const meus = itens.filter((i) => Number(i.os) === Number(os.id));
	const comResponsavel = meus.find((i) => i.mecanico) || {};
	const comFornecedor = meus.find((i) => i.fornecedor) || {};
	const contador = Number(os.hr_equipamento) || Number(os.km_equipamento) || 0;
	const anterior = Number(os.hr_equipamento_ant) || Number(os.km_equipamento_ant) || 0;
	return {
		id: os.id, situacao: os.status || 'ABERTO', situacao_texto: regras.SITUACOES_OS[os.status] || os.status || '',
		data: regras.dataIso(os.data_ordem) || null, data_servico: regras.dataIso(os.data_servico) || null, data_execucao: regras.dataIso(os.data_execucao) || null,
		contador, contador_anterior: anterior, data_contador: regras.dataIso(os.data_contador) || null,
		// Compatível com a janela antiga: km e horímetro separados
		km: Number(os.km_equipamento) || 0, horimetro: Number(os.hr_equipamento) || 0,
		observacoes: String(os.observacoes || '').trim(),
		mecanico: comResponsavel.mecanico || null, fornecedor: comFornecedor.fornecedor || null,
		produtos: meus.filter((i) => i.produto).map((i) => ({ produto_id: i.produto.codigo, descricao: i.produto.descricao, quantidade: i.quantidade })),
		servicos: meus.filter((i) => i.servico).map((i) => ({ servico_id: i.servico.codigo, descricao: i.servico.descricao, quantidade: i.quantidade, observacao: i.observacao })),
		itens: meus.map((i) => `${(i.produto || i.servico || {}).descricao || 'Item'} (${i.quantidade.toLocaleString('pt-BR')})`).join('; '),
	};
}

const COLUNAS_OS = `ID id, DATA_ORDEM data_ordem, DATA_SERVICO data_servico, DATA_EXECUCAO data_execucao, STATUS status, KM_EQUIPAMENTO km_equipamento,
	HR_EQUIPAMENTO hr_equipamento, KM_EQUIPAMENTO_ANT km_equipamento_ant, HR_EQUIPAMENTO_ANT hr_equipamento_ant, DATA_CONTADOR data_contador, OBSERVACOES observacoes`;

/** GET /veiculos/:id/ordens_servico — ordens do veículo (mais recentes primeiro), com itens, mecânico e fornecedor. */
module.exports.ordensServico = async function (req, res) {
	if (!(await exigir(req, res, 'consultar'))) return;
	try {
		const codigo = codigoDe(req.params.id);
		const v = await veiculo(codigo);
		if (!v) return res.status(404).json({ message: 'Veículo não encontrado.' });
		const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const situacao = regras.SITUACOES_OS[String(req.query.situacao || '').toUpperCase()] ? String(req.query.situacao).toUpperCase() : '';
		const filtro = situacao ? ' AND STATUS = :situacao' : '';
		const [[tot], linhas] = await Promise.all([
			consultar(publico, `SELECT COUNT(*) total FROM ordem_servico WHERE EQUIPAMENTO_ID = :codigo${filtro}`, { codigo, situacao }),
			consultar(publico, `SELECT ${COLUNAS_OS} FROM ordem_servico WHERE EQUIPAMENTO_ID = :codigo${filtro} ORDER BY DATA_ORDEM DESC, ID DESC LIMIT :limit OFFSET :offset`, { codigo, situacao, limit, offset }),
		]);
		const itens = await itensDasOrdens(linhas.map((l) => l.id));
		res.json({ veiculo: cabecalho(v), decimais: await casasQuantidade(), total: Number(tot.total) || 0, data: linhas.map((l) => paraTela(l, itens)) });
	} catch (erro) {
		falha(res, erro, 'Não foi possível consultar as ordens de serviço do veículo.');
	}
};

/** GET /veiculos/:id/ordens_servico/:os — uma ordem completa (formulário e impressão). */
module.exports.ordemServico = async function (req, res) {
	if (!(await exigir(req, res, 'consultar'))) return;
	try {
		const codigo = codigoDe(req.params.id);
		const v = await veiculo(codigo);
		if (!v) return res.status(404).json({ message: 'Veículo não encontrado.' });
		const [os] = await consultar(publico, `SELECT ${COLUNAS_OS} FROM ordem_servico WHERE ID = :os AND EQUIPAMENTO_ID = :codigo`, { os: Number(req.params.os) || 0, codigo });
		if (!os) return res.status(404).json({ message: 'Ordem de serviço não encontrada neste veículo.' });
		const [dados] = await consultar(publico, `SELECT TRIM(ma.DESCRICAO) marca, TRIM(mo.DESCRICAO) modelo, v.ANO ano, TRIM(v.FROTA) frota, TRIM(v.UF_PLACA) uf_placa,
			TRIM(COALESCE(NULLIF(TRIM(c.APELIDO), ''), c.NOME)) cliente
			FROM cad_veic v LEFT JOIN cad_marc ma ON ma.CODIGO = v.MARCA LEFT JOIN cad_mode mo ON mo.CODIGO = v.MODELO
			LEFT JOIN cad_clie c ON c.CODIGO = v.CLIENTE AND v.CLIENTE > 0 WHERE v.CODIGO = :codigo`, { codigo });
		res.json({ veiculo: { ...cabecalho(v), ...(dados || {}) }, decimais: await casasQuantidade(), ...paraTela(os, await itensDasOrdens([os.id])) });
	} catch (erro) {
		falha(res, erro, 'Não foi possível consultar a ordem de serviço.');
	}
};

/** Códigos que não existem nos cadastros (o desktop grava 0 para "sem vínculo": sem chave estrangeira). */
async function vinculosInexistentes(n, t) {
	const problemas = [];
	const faltam = async (tabela, codigos, rotulo) => {
		if (!codigos.length) return;
		const achados = await consultar(publico, `SELECT CODIGO codigo FROM ${tabela} WHERE CODIGO IN (:c)`, { c: codigos }, t);
		const ok = new Set(achados.map((a) => Number(a.codigo)));
		codigos.filter((c) => !ok.has(c)).forEach((c) => problemas.push(`${rotulo} ${c} não encontrado`));
	};
	await faltam('cad_prod', n.produtos.map((p) => p.codigo), 'Produto');
	await faltam('cad_serv', n.servicos.map((s) => s.codigo), 'Serviço');
	await faltam('cad_vend', n.dados.mecanico_id ? [n.dados.mecanico_id] : [], 'Mecânico (colaborador)');
	await faltam('cad_forn', n.dados.fornecedor_id ? [n.dados.fornecedor_id] : [], 'Fornecedor');
	return problemas;
}

/** Texto da ordem para o log (no histórico do veículo). */
function resumoLog(n, controla) {
	const itens = [...n.produtos.map((p) => `produto ${p.codigo} (${p.quantidade.toLocaleString('pt-BR')})`), ...n.servicos.map((s) => `serviço ${s.codigo} (${s.quantidade.toLocaleString('pt-BR')})`)];
	return {
		situacao: regras.SITUACOES_OS[n.dados.situacao] || n.dados.situacao,
		data_ordem: regras.dataBr(n.dados.data_ordem), data_servico: regras.dataBr(n.dados.data_servico), data_execucao: regras.dataBr(n.dados.data_execucao),
		contador: n.dados.contador ? regras.formatarContador(n.dados.contador, controla) : '',
		mecanico: n.dados.mecanico_id ? String(n.dados.mecanico_id) : '', fornecedor: n.dados.fornecedor_id ? String(n.dados.fornecedor_id) : '',
		observacoes: n.dados.observacoes, itens: itens.join('; '),
	};
}
const ROTULOS_LOG = { situacao: 'situação', data_ordem: 'data da ordem', data_servico: 'data prevista do serviço', data_execucao: 'data de execução', contador: 'contador', mecanico: 'mecânico (código)', fornecedor: 'fornecedor (código)', observacoes: 'observações', itens: 'itens' };
const prefixar = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [`os_${k}`, v]));
const rotulosOS = (id) => Object.fromEntries(Object.entries(ROTULOS_LOG).map(([k, v]) => [`os_${k}`, `Ordem de serviço ${id}: ${v}`]));

/** Ordem lida do banco no formato de normalizarOS (para o "antes" do log). */
function normalizadaDoBanco(os, itens) {
	const t = paraTela(os, itens);
	return {
		dados: { situacao: t.situacao, data_ordem: t.data || '', data_servico: t.data_servico || '', data_execucao: t.data_execucao || '', contador: t.contador,
			mecanico_id: t.mecanico ? Number(t.mecanico.codigo) : 0, fornecedor_id: t.fornecedor ? Number(t.fornecedor.codigo) : 0, observacoes: t.observacoes },
		produtos: t.produtos.map((p) => ({ codigo: Number(p.produto_id), quantidade: p.quantidade })),
		servicos: t.servicos.map((s) => ({ codigo: Number(s.servico_id), quantidade: s.quantidade })),
	};
}

/** POST /veiculos/:id/ordens_servico e PUT /veiculos/:id/ordens_servico/:os. */
async function gravarOS(req, res, osId) {
	if (!(await exigir(req, res, 'alterar'))) return;
	const codigo = codigoDe(req.params.id);
	const agora = hoje();
	let t;
	try {
		// Códigos vindos das buscas podem estar codificados (COD_HASHED); números puros valem como estão
		const cod = (v) => (/^\d+$/.test(String(v ?? '').trim()) ? Number(v) : codigoDe(v));
		const corpo = { ...(req.body || {}) };
		corpo.mecanico_id = cod(corpo.mecanico_id);
		corpo.fornecedor_id = cod(corpo.fornecedor_id);
		corpo.produtos = (Array.isArray(corpo.produtos) ? corpo.produtos : []).map((p) => ({ ...p, produto_id: cod(p && p.produto_id) }));
		corpo.servicos = (Array.isArray(corpo.servicos) ? corpo.servicos : []).map((x) => ({ ...x, servico_id: cod(x && x.servico_id) }));
		const n = regras.normalizarOS(corpo, { decimais: await casasQuantidade(), hoje: agora.data });
		t = await publico.transaction();
		const v = await veiculo(codigo, t);
		if (!v) { await t.rollback(); return res.status(404).json({ message: 'Veículo não encontrado.' }); }
		let atual = null;
		if (osId) {
			[atual] = await consultar(publico, `SELECT ${COLUNAS_OS} FROM ordem_servico WHERE ID = :os AND EQUIPAMENTO_ID = :codigo FOR UPDATE`, { os: osId, codigo }, t);
			if (!atual) { await t.rollback(); return res.status(404).json({ message: 'Ordem de serviço não encontrada neste veículo.' }); }
		}
		const problemas = [...n.problemas, ...(n.problemas.length ? [] : await vinculosInexistentes(n, t))];
		if (problemas.length) { await t.rollback(); return res.status(422).json({ message: problemas.join('; '), erros: problemas }); }

		const controla = v.CONTROLA_MANUTENCAO || 'QUILOMETROS';
		const horas = controla === 'HORAS';
		const contador = n.dados.contador;
		const campos = {
			DATA_ORDEM: n.dados.data_ordem, EQUIPAMENTO_ID: codigo, KM_EQUIPAMENTO: horas ? 0 : Math.round(contador), HR_EQUIPAMENTO: horas ? contador : 0,
			DATA_SERVICO: n.dados.data_servico || regras.DATA_VAZIA, OBSERVACOES: n.dados.observacoes, STATUS: n.dados.situacao,
			DATA_EXECUCAO: n.dados.data_execucao || regras.DATA_VAZIA,
		};
		let id = osId;
		let antesItens = [];
		if (osId) {
			antesItens = await itensDasOrdens([osId]);
			await executar(`UPDATE ordem_servico SET ${Object.keys(campos).map((c) => `${c} = :${c}`).join(', ')} WHERE ID = :id`, { ...campos, id }, t);
			await executar('DELETE FROM ordem_servico_item WHERE ORDEM_SERVICO_ID = :id', { id }, t);
		} else {
			// Leitura do veículo antes da ordem (o desktop grava em KM/HR_EQUIPAMENTO_ANT e DATA_CONTADOR)
			const leitura = regras.leituraAtual(v, controla);
			Object.assign(campos, { KM_EQUIPAMENTO_ANT: horas ? 0 : Math.round(leitura.contador), HR_EQUIPAMENTO_ANT: horas ? leitura.contador : 0, DATA_CONTADOR: leitura.data || regras.DATA_VAZIA });
			[id] = await executar(`INSERT INTO ordem_servico (${Object.keys(campos).join(', ')}) VALUES (${Object.keys(campos).map((c) => `:${c}`).join(', ')})`, campos, t);
		}
		const linhas = [
			...n.produtos.map((p) => [p.codigo, 0, p.quantidade, '']),
			...n.servicos.map((s) => [0, s.codigo, s.quantidade, s.observacao]),
		];
		for (const [produto, servico, quantidade, observacao] of linhas) {
			await executar(`INSERT INTO ordem_servico_item (ORDEM_SERVICO_ID, PRODUTO_ID, SERVICO_ID, MECANICO_ID, FORNECEDOR_ID, QUANTIDADE, OBSERVACOES_ITEM)
				VALUES (:id, :produto, :servico, :mecanico, :fornecedor, :quantidade, :observacao)`, { id, produto, servico, mecanico: n.dados.mecanico_id, fornecedor: n.dados.fornecedor_id, quantidade, observacao }, t);
		}
		// Contador informado: última revisão do veículo (e o último atendimento, se passar a leitura atual)
		const colunasVeiculo = regras.contadoresDaOS(n.dados, v, controla);
		if (Object.keys(colunasVeiculo).length) {
			await executar(`UPDATE cad_veic SET ${Object.keys(colunasVeiculo).map((c) => `${c} = :${c}`).join(', ')} WHERE CODIGO = :codigo`, { ...colunasVeiculo, codigo }, t);
		}
		await t.commit();

		await auditoria.registrar(req, {
			tabela: 'cad_veic', entidade: 'Veículo', registroId: codigo, acao: 'A', descricao: v.PLACA,
			antes: atual ? prefixar(resumoLog(normalizadaDoBanco(atual, antesItens), controla)) : { os_incluida: '' },
			depois: { ...(atual ? {} : { os_incluida: `nº ${id}` }), ...prefixar(resumoLog(n, controla)) },
			rotulos: { os_incluida: 'Ordem de serviço incluída', ...rotulosOS(id) },
		});
		res.json({ id, message: osId ? `Ordem de serviço ${id} alterada.` : `Ordem de serviço ${id} incluída.`, veiculo_atualizado: Object.keys(colunasVeiculo).length > 0 });
	} catch (erro) {
		if (t && !t.finished) await t.rollback().catch(() => {});
		falha(res, erro, 'Não foi possível gravar a ordem de serviço.');
	}
}

module.exports.incluirOrdemServico = (req, res) => gravarOS(req, res, 0);
module.exports.alterarOrdemServico = (req, res) => gravarOS(req, res, Number(req.params.os) || -1);
