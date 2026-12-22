const principal = require('../../databases/sq_principal');
const { compilar, ErroFiltro, sqlComValores } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtros = require('../../controllers/imobiliaria/shp_chamada_capital_filtros');
const ordens = require('./shp_ordem_fatur');
const { impedimentos, barrar, apagarTitulos } = require('./shp_ordem_faturamento');
const { caixaAberto } = require('./ordem_repasse_acoes');
const { cent, reais } = require('./shp_ordem_calculo');
const calc = require('./shp_chamada_calculo');

/*
 * Shopping > Ordens de chamada de capital (SAX desktop: SHOPPING/u_consultaOrdensChamadaCapital.pas,
 * u_cadastroOrdensChamadaCapital.pas e FuncoesShopping.pas): cadastro, prévia, definitivo e estorno, sem HTTP. As contas
 * ficam em shp_chamada_calculo.js. Decisões em docs/shopping/README.md.
 *   - divide um valor entre os PROPRIETÁRIOS dos boxes ativos, pelo coeficiente do box e pela quota; gera só títulos no
 *     contas a receber, sem nota;
 *   - a prévia guarda uma linha por box e proprietário (shp_chamadacap_previa). Alterar a ordem apaga a prévia; mudança em
 *     box, proprietário ou cliente a deixa desatualizada: ao ler e no definitivo tudo é calculado de novo e comparado;
 *   - definitivo tudo ou nada, com a ordem travada: um título por proprietário (opção do cadastro do fornecedor) ou por box;
 *   - estorno apaga títulos e prévia; barrado com título recebido, agrupado, descontado, com boleto registrado ou em remessa.
 * Diferente do desktop: o definitivo liga só os boxes desta ordem (lá, os de todas as prévias do proprietário) e não mexe na
 * primeira e na última compra do cliente.
 * `filtroFilial` é o trecho de filiais.condicao(req, 'O.FILIAL'): ordem de empresa não liberada "não existe".
 */

const { ErroOrdem, codigoReal, descrever, br, fmt } = ordens;
const { consultar, executar, inserir, inserirVarias, PUB, FIN, int, txt, hoje, dataIso, invalido, codificar, escaparLike, centavos, nomesDosPlanos } = ordens.base;
const { SQL, SITUACOES, dataSql } = filtros;
const MAX_VALOR = 99999999.99;
const MAX_DESCRICAO = 100;
const MAX_OBSERVACAO = 500;

const contar = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// ---------------------------------------------------------------- leitura e listagem

const CAMPOS_LEITURA = () => `O.CODIGO codigo, TRIM(O.DESCRICAO) descricao, ${dataSql('O.DATA_FATUR')} data_fatur, ${dataSql('O.VENCIMENTO')} vencimento,
	O.VALOR valor, O.TOTAL_CALCULADO total_calculado, O.FILIAL filial, ${SQL.empresa()} empresa_nome, O.ID_TIPRECE tipo_recebimento, TRIM(TR.NOME) tipo_recebimento_nome,
	O.ID_PLANO plano_financeiro, TRIM(PF.NOME) plano_nome, O.ID_CENTROCUSTO centro_custo, TRIM(CC.NOME) centro_custo_nome, TRIM(O.OBSERVACAO) observacao,
	O.DEFINITIVO definitivo, ${SQL.situacao()} situacao`;

function normalizar(l) {
	return {
		...l,
		codigo: codificar(l.codigo), numero: int(l.codigo), descricao: txt(l.descricao), filial: int(l.filial), empresa_nome: txt(l.empresa_nome),
		valor: Number(l.valor) || 0, total_calculado: Number(l.total_calculado) || 0, observacao: txt(l.observacao),
		tipo_recebimento: int(l.tipo_recebimento), tipo_recebimento_nome: txt(l.tipo_recebimento_nome), plano_financeiro: int(l.plano_financeiro), plano_nome: txt(l.plano_nome),
		centro_custo: int(l.centro_custo), centro_custo_nome: txt(l.centro_custo_nome), definitivo: l.definitivo === 'S' ? 'S' : 'N',
	};
}

async function ler(codigo, filtroFilial = '', transaction) {
	const [l] = await consultar(`SELECT ${CAMPOS_LEITURA()} FROM ${filtros.FROM()} WHERE O.CODIGO = :codigo ${filtroFilial}`, { codigo }, transaction);
	if (!l) throw new ErroOrdem('nao_encontrado', `Ordem de chamada de capital ${codigo} não encontrada.`);
	return normalizar(l);
}

/** Trava a ordem até o fim da transação e devolve como está agora. */
async function travarOrdem(codigo, filtroFilial, transaction) {
	await consultar('SELECT CODIGO codigo FROM shp_ordens_chamadacap WHERE CODIGO = :codigo FOR UPDATE', { codigo }, transaction);
	return ler(codigo, filtroFilial, transaction);
}

const ORDENACOES = {
	codigo: 'O.CODIGO', descricao: 'O.DESCRICAO', filial: 'O.FILIAL', data_fatur: 'O.DATA_FATUR', vencimento: 'O.VENCIMENTO', valor: 'O.VALOR', total_calculado: 'O.TOTAL_CALCULADO', situacao: 'situacao',
};

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && ORDENACOES[pedida.campo]) return `${ORDENACOES[pedida.campo]} ${direcao}, O.CODIGO DESC`;
		if (pedida && extras.includes(pedida.campo)) return `\`col_${pedida.campo}\` ${direcao}, O.CODIGO DESC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'O.CODIGO DESC';
}

function montarWhere(q, { permitido, filtroFilial }) {
	const where = [`O.CODIGO <> 0 ${filtroFilial}`];
	const repl = {};
	if (q.ids) {
		const ids = [...new Set(String(q.ids).split(',').map(codigoReal).filter((c) => c > 0))];
		where.push(ids.length ? `O.CODIGO IN (${ids.join(',')})` : '1 = 0');
	}
	if (SITUACOES[q.situacao]) { where.push(`${SQL.situacao()} = :situacao`); repl.situacao = q.situacao; }
	if (int(q.filial) > 0) { where.push('O.FILIAL = :filial'); repl.filial = int(q.filial); }
	if (dataIso(q.vencimento_inicio)) { where.push('O.VENCIMENTO >= :vencimentoInicio'); repl.vencimentoInicio = dataIso(q.vencimento_inicio); }
	if (dataIso(q.vencimento_fim)) { where.push('O.VENCIMENTO <= :vencimentoFim'); repl.vencimentoFim = dataIso(q.vencimento_fim); }
	const texto = String(q.texto || '').trim();
	if (texto) {
		repl.texto = `%${escaparLike(texto)}%`;
		const busca = ['O.DESCRICAO LIKE :texto', 'O.OBSERVACAO LIKE :texto', 'TR.NOME LIKE :texto', 'PF.NOME LIKE :texto'];
		if (/^\d+$/.test(texto)) { busca.push('O.CODIGO = :numeroBusca'); repl.numeroBusca = Number(texto); }
		where.push(`(${busca.join(' OR ')})`);
	}
	if (q.avancado) {
		try {
			const compilado = compilar(q.avancado, filtros.campos(), { permitido });
			if (compilado.sql) where.push(`(${sqlComValores(compilado, (v) => principal.escape(v))})`);
		} catch (erro) {
			if (erro instanceof ErroFiltro) throw new ErroOrdem('invalido', erro.message, { erros: [erro.message] });
			throw erro;
		}
	}
	return { condicao: where.join(' AND '), repl };
}

/** Listagem, com os totais de todos os registros dos filtros. */
async function listar(q, { permitido, filtroFilial = '' }) {
	const { condicao, repl } = montarWhere(q, { permitido, filtroFilial });
	const [t] = await consultar(`SELECT COUNT(*) total, SUM(O.VALOR) valor, SUM(O.TOTAL_CALCULADO) calculado FROM ${filtros.FROM()} WHERE ${condicao}`, repl);
	const total = int(t && t.total);
	const totais = { valor: centavos(t && t.valor), calculado: centavos(t && t.calculado) };
	if (q.somente_total === '1') return { total, totais };
	const catalogo = filtros.colunas();
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas, permitido).filter((c) => catalogo[c].sql) : [];
	const limite = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const pagina = limite > 0 ? `LIMIT ${limite} OFFSET ${Math.max(int(q.offset), 0)}` : '';
	const linhas = await consultar(`SELECT ${CAMPOS_LEITURA()} ${extras.map((c) => `, ${catalogo[c].sql} \`col_${c}\``).join('')}
		FROM ${filtros.FROM()} WHERE ${condicao} ORDER BY ${ordenacao(q.ordem, extras)} ${pagina}`, repl);
	return { total, totais, data: linhas.map(normalizar) };
}

// ---------------------------------------------------------------- opções e validação

/** Parâmetros do sistema do Shopping usados na chamada de capital. */
async function parametrosDaChamada(transaction) {
	const [p] = await consultar('SELECT COALESCE(SERV_CHAMADACAPITAL, 0) servico, COALESCE(CLIENTE_DIFER_CHAMADACAPITAL, 0) cliente FROM parametros LIMIT 1', {}, transaction);
	const servico = int(p && p.servico);
	const [s] = servico ? await consultar(`SELECT CODIGO codigo FROM ${PUB()}.cad_serv WHERE CODIGO = :servico`, { servico }, transaction) : [];
	return { servico: s ? servico : 0, clienteDiferenca: int(p && p.cliente) };
}

/** Tipo de recebimento da empresa (ou de todas), ou null. */
async function tipoRecebimento(codigo, filial, transaction) {
	if (!(codigo > 0)) return null;
	const [t] = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, COALESCE(ATIVO, 'S') ativo, COALESCE(ACRESCIMO, 0) acrescimo FROM ${FIN()}.tip_rece
		WHERE CODIGO = :codigo AND (COALESCE(FILIAL, 0) = 0 OR FILIAL = :filial)`, { codigo, filial }, transaction);
	return t ? { codigo: int(t.codigo), nome: txt(t.nome), ativo: t.ativo !== 'N', acrescimo: Number(t.acrescimo) || 0 } : null;
}

/** Tipos de recebimento e as sugestões da empresa escolhida, a soma dos coeficientes e o que falta nos parâmetros. */
async function opcoesDaEmpresa(filial, transaction) {
	const tipos = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${FIN()}.tip_rece WHERE COALESCE(ATIVO, 'S') <> 'N' AND (COALESCE(FILIAL, 0) = 0 OR FILIAL = :filial) ORDER BY NOME`, { filial }, transaction);
	const [e] = await consultar('SELECT COALESCE(RECEB_CHAMADACAP_ID, 0) tipo, COALESCE(PLANO_CHAMADACAP_ID, 0) plano FROM empresas WHERE FILIAL = :filial', { filial }, transaction);
	const plano = int(e && e.plano);
	const nomes = await nomesDosPlanos([plano], transaction);
	const lista = tipos.map((t) => ({ codigo: int(t.codigo), nome: txt(t.nome) }));
	const tipo = int(e && e.tipo);
	return {
		tipos_recebimento: lista, tipo_recebimento: lista.some((t) => t.codigo === tipo) ? tipo : 0,
		plano_financeiro: nomes[plano] ? plano : 0, plano_nome: nomes[plano] || '',
	};
}

/** Soma dos coeficientes dos boxes ativos e se o serviço da chamada está nos parâmetros. */
async function situacaoDoCadastro(transaction) {
	const [c] = await consultar("SELECT COALESCE(SUM(COEF_CHAMADACAPITAL), 0) soma, SUM(COEF_CHAMADACAPITAL > 0) boxes FROM boxes WHERE ATIVO = 'True'", {}, transaction);
	const { servico } = await parametrosDaChamada(transaction);
	return { soma_coeficientes: Number(Number(c && c.soma).toFixed(7)) || 0, boxes: int(c && c.boxes), servico_definido: servico > 0 ? 'S' : 'N' };
}

const SEM_SERVICO = 'Falta o serviço da chamada de capital em Parâmetros > Parâmetros do sistema > Shopping.';

async function validar(c, { antes = null, liberadas = null, transaction }) {
	const d = {
		descricao: txt(c.descricao), data_fatur: dataIso(c.data_fatur), vencimento: dataIso(c.vencimento), valor: Number(c.valor), filial: int(c.filial),
		tipo_recebimento: int(c.tipo_recebimento), plano: codigoReal(c.plano_financeiro), centro_custo: codigoReal(c.centro_custo), observacao: txt(c.observacao),
	};
	const problemas = [];
	if (d.filial <= 0) problemas.push('Informe a empresa.');
	else if (liberadas && !liberadas.map(Number).includes(d.filial)) problemas.push(`A empresa ${d.filial} não está liberada para você.`);
	else if (!antes || antes.filial !== d.filial) {
		const [e] = await consultar("SELECT COALESCE(ATIVO, 'S') ativo FROM empresas WHERE FILIAL = :f", { f: d.filial }, transaction);
		if (!e) problemas.push(`Empresa ${d.filial} não encontrada.`);
		else if (e.ativo === 'N') problemas.push(`A empresa ${d.filial} está inativa.`);
	}
	if (d.descricao.length > MAX_DESCRICAO) problemas.push(`A descrição tem no máximo ${MAX_DESCRICAO} caracteres.`);
	if (d.observacao.length > MAX_OBSERVACAO) problemas.push(`A observação tem no máximo ${MAX_OBSERVACAO} caracteres.`);
	if (!d.data_fatur) problemas.push('Informe a data do faturamento.');
	if (!d.vencimento) problemas.push('Informe o vencimento.');
	else if (d.data_fatur && d.vencimento < d.data_fatur) problemas.push('O vencimento não pode ser antes da data do faturamento.');
	if (!(Number.isFinite(d.valor) && centavos(d.valor) > 0 && d.valor <= MAX_VALOR)) problemas.push('Informe o valor da ordem (maior que zero).');
	if (d.tipo_recebimento <= 0) problemas.push('Informe o tipo de recebimento.');
	else {
		const t = await tipoRecebimento(d.tipo_recebimento, d.filial, transaction);
		if (!t) problemas.push(`O tipo de recebimento ${d.tipo_recebimento} não existe ou é de outra empresa.`);
		else if (!t.ativo && !(antes && antes.tipo_recebimento === d.tipo_recebimento)) problemas.push(`O tipo de recebimento ${t.nome} está inativo.`);
	}
	if (d.plano <= 0) problemas.push('Informe o plano financeiro.');
	else if (!(await nomesDosPlanos([d.plano], transaction))[d.plano]) problemas.push(`O plano financeiro ${d.plano} não existe ou não é uma conta que recebe lançamentos.`);
	if (d.centro_custo > 0) {
		const [cc] = await consultar('SELECT CODIGO codigo FROM centro_custo WHERE CODIGO = :codigo', { codigo: d.centro_custo }, transaction);
		if (!cc) problemas.push(`O centro de custo ${d.centro_custo} não existe.`);
	}
	if (!(await parametrosDaChamada(transaction)).servico) problemas.push(SEM_SERVICO);
	if (problemas.length) throw invalido(problemas);
	d.valor = centavos(d.valor);
	return d;
}

/** Outra ordem da mesma empresa e vencimento: só grava com a confirmação. */
async function conferirRepetida(d, ignorar, transaction) {
	const repetidas = await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM shp_ordens_chamadacap
		WHERE FILIAL = :filial AND VENCIMENTO = :vencimento AND CODIGO <> :ignorar ORDER BY CODIGO LIMIT 5`, { filial: d.filial, vencimento: d.vencimento, ignorar }, transaction);
	if (!repetidas.length) return;
	throw new ErroOrdem('confirmar', `Já existe chamada de capital desta empresa com vencimento em ${br(d.vencimento)}: ${repetidas.map((r) => descrever({ numero: r.codigo, descricao: txt(r.descricao) })).join('; ')}.`, { confirmar: true });
}

// ---------------------------------------------------------------- gravação

const COLUNAS = {
	descricao: 'DESCRICAO', data_fatur: 'DATA_FATUR', vencimento: 'VENCIMENTO', valor: 'VALOR', filial: 'FILIAL', tipo_recebimento: 'ID_TIPRECE', plano: 'ID_PLANO', centro_custo: 'ID_CENTROCUSTO', observacao: 'OBSERVACAO',
};

async function incluir(corpo, { liberadas = null } = {}) {
	const c = corpo || {};
	const codigo = await principal.transaction(async (transaction) => {
		const d = await validar(c, { liberadas, transaction });
		if (c.confirmar !== 'S') await conferirRepetida(d, 0, transaction);
		return inserir(`INSERT INTO shp_ordens_chamadacap (${Object.values(COLUNAS).join(', ')}, TOTAL_CALCULADO, DEFINITIVO)
			VALUES (${Object.keys(COLUNAS).map((k) => `:${k}`).join(', ')}, 0, 'N')`, d, transaction);
	});
	return ler(codigo);
}

/** Títulos da ordem que ainda existem no contas a receber. */
const titulosDaOrdem = async (codigo, transaction) => (await consultar(`SELECT DISTINCT r.CODIGO codigo FROM shp_chamadacap_box v JOIN ${FIN()}.ct_receb r ON r.CODIGO = v.ID_CT_RECEB
	WHERE v.ID_ORDEM = :codigo AND v.ID_CT_RECEB > 0`, { codigo }, transaction)).map((t) => int(t.codigo));

async function apagarPrevia(codigo, transaction) {
	const apagadas = await executar('DELETE FROM shp_chamadacap_previa WHERE ID_ORDEM = :codigo', { codigo }, transaction);
	await executar('DELETE FROM shp_chamadacap_definitivo WHERE ID_ORDEM = :codigo', { codigo }, transaction);
	await executar('DELETE FROM shp_chamadacap_box WHERE ID_ORDEM = :codigo', { codigo }, transaction);
	await executar('UPDATE shp_ordens_chamadacap SET TOTAL_CALCULADO = 0 WHERE CODIGO = :codigo', { codigo }, transaction);
	return apagadas;
}

/** Barra a ordem definitiva e a que tem títulos ligados (definitivo do desktop interrompido no meio). */
async function exigirAberta(ordem, acao, transaction) {
	if (ordem.definitivo === 'S') throw new ErroOrdem('em_uso', `A ordem ${ordem.numero} já é definitiva. Para ${acao}, estorne a ordem.`);
	if ((await titulosDaOrdem(ordem.numero, transaction)).length) throw new ErroOrdem('em_uso', `A ordem ${ordem.numero} tem títulos ligados a ela. Estorne a ordem antes de ${acao}.`);
}

/** Altera a ordem ainda não definitiva e apaga a prévia. Devolve { antes, depois, previa_apagada }. */
async function alterar(id, corpo, { filtroFilial = '', liberadas = null } = {}) {
	const c = corpo || {};
	const codigo = codigoReal(id);
	const { antes, apagada } = await principal.transaction(async (transaction) => {
		const atual = await travarOrdem(codigo, filtroFilial, transaction);
		await exigirAberta(atual, 'alterar', transaction);
		const d = await validar(c, { antes: atual, liberadas, transaction });
		if (c.confirmar !== 'S' && (d.filial !== atual.filial || d.vencimento !== atual.vencimento)) await conferirRepetida(d, codigo, transaction);
		const mudou = Object.keys(COLUNAS).some((k) => d[k] !== (k === 'plano' ? atual.plano_financeiro : atual[k]));
		if (!mudou) return { antes: atual, apagada: false };
		const linhas = await apagarPrevia(codigo, transaction);
		await executar(`UPDATE shp_ordens_chamadacap SET ${Object.entries(COLUNAS).map(([k, col]) => `${col} = :${k}`).join(', ')} WHERE CODIGO = :codigo`, { ...d, codigo }, transaction);
		return { antes: atual, apagada: linhas > 0 };
	});
	return { antes, depois: await ler(codigo), previa_apagada: apagada };
}

/** Exclui as ordens informadas (números separados por vírgula), tudo ou nada. */
async function excluir(ids, { filtroFilial = '' } = {}) {
	const codigos = [...new Set(String(ids).split(',').map(codigoReal).filter((x) => x > 0))].sort((a, b) => a - b);
	if (!codigos.length) throw new ErroOrdem('invalido', 'Informe as ordens a excluir.');
	return principal.transaction(async (transaction) => {
		const registros = [];
		const bloqueados = [];
		for (const codigo of codigos) {
			const r = await travarOrdem(codigo, filtroFilial, transaction);
			const titulos = await titulosDaOrdem(codigo, transaction);
			if (r.definitivo === 'S') bloqueados.push({ codigo: r.codigo, nome: descrever(r), usos: ['já é definitiva; estorne antes de excluir'] });
			else if (titulos.length) bloqueados.push({ codigo: r.codigo, nome: descrever(r), usos: [`tem ${contar(titulos.length, 'título ligado', 'títulos ligados')}; estorne antes de excluir`] });
			registros.push(r);
		}
		if (bloqueados.length) {
			throw new ErroOrdem('em_uso', `Nenhuma ordem foi excluída. Não podem ser excluídas: ${bloqueados.map((b) => `${b.nome}: ${b.usos[0]}`).join('; ')}.`, { bloqueados });
		}
		for (const codigo of codigos) {
			await apagarPrevia(codigo, transaction);
			await executar('DELETE FROM shp_ordens_chamadacap WHERE CODIGO = :codigo', { codigo }, transaction);
		}
		return registros;
	});
}

// ---------------------------------------------------------------- cálculo

const ENDERECO = { ENDERECO: 'endereço', NUMERO: 'número', CIDADE: 'cidade' };

/**
 * Boxes ativos com o coeficiente e os proprietários, cada um com o cliente que recebe o título: o "Cliente cópia" do
 * fornecedor; senão o cliente que aponta para ele; senão o de mesmo CPF/CNPJ (o desktop também procura pelo documento).
 */
async function boxesDaChamada(transaction) {
	const boxes = await consultar("SELECT ID_BOX box, TRIM(NUMERO) nome, COEF_CHAMADACAPITAL coeficiente FROM boxes WHERE ATIVO = 'True' ORDER BY ID_BOX", {}, transaction);
	const socios = await consultar(`SELECT s.LIG_ID_BOX box, s.LIG_CODIGO_SOCIO codigo, s.QUOTA_SOCIO quota, s.PRINCIPAL principal
		FROM box_socios s JOIN boxes b ON b.ID_BOX = s.LIG_ID_BOX AND b.ATIVO = 'True' WHERE b.COEF_CHAMADACAPITAL > 0 ORDER BY s.LIG_ID_BOX, s.ID_CONTROLE`, {}, transaction);
	const codigos = [...new Set(socios.map((s) => int(s.codigo)).filter((c) => c > 0))];
	const fornecedores = codigos.length ? await consultar(`SELECT f.CODIGO codigo, TRIM(f.RAZAO_SOCIAL) nome, TRIM(f.CNPJ) documento, f.AGRUP_CHAMADACAP agrupar,
			COALESCE(c.CODIGO, (SELECT MIN(k.CODIGO) FROM ${PUB()}.cad_clie k WHERE k.FORNECEDOR_COPIA_ID = f.CODIGO), 0) cliente
		FROM ${PUB()}.cad_forn f LEFT JOIN ${PUB()}.cad_clie c ON c.CODIGO = f.CLIENTE_COPIA_ID AND f.CLIENTE_COPIA_ID > 0 WHERE f.CODIGO IN (:codigos)`, { codigos }, transaction) : [];
	const documentos = [...new Set(fornecedores.filter((f) => !int(f.cliente) && /[1-9]/.test(txt(f.documento))).map((f) => txt(f.documento)))];
	const porDocumento = new Map((documentos.length ? await consultar(`SELECT TRIM(CPF) documento, MIN(CODIGO) cliente FROM ${PUB()}.cad_clie WHERE CPF IN (:documentos) GROUP BY TRIM(CPF)`, { documentos }, transaction) : [])
		.map((c) => [txt(c.documento), int(c.cliente)]));
	const clienteDe = (f) => int(f.cliente) || porDocumento.get(txt(f.documento)) || 0;
	const clientes = [...new Set(fornecedores.map(clienteDe).filter((c) => c > 0))];
	const enderecos = new Map((clientes.length ? await consultar(`SELECT CODIGO codigo, TRIM(ENDERECO) ENDERECO, TRIM(NUMERO) NUMERO, TRIM(CIDADE) CIDADE FROM ${PUB()}.cad_clie WHERE CODIGO IN (:clientes)`, { clientes }, transaction) : [])
		.map((c) => [int(c.codigo), Object.keys(ENDERECO).filter((k) => !txt(c[k])).map((k) => ENDERECO[k])]));
	const cadastro = new Map(fornecedores.map((f) => [int(f.codigo), { nome: txt(f.nome), cliente: clienteDe(f), agrupar: f.agrupar === 'S' }]));

	const porBox = new Map();
	for (const s of socios) {
		if (!porBox.has(int(s.box))) porBox.set(int(s.box), []);
		porBox.get(int(s.box)).push(s);
	}
	return boxes.map((b) => {
		const dele = porBox.get(int(b.box)) || [];
		// Linha sem o código do sócio vale o proprietário principal do box, como no desktop
		const principalDoBox = int((dele.find((s) => s.principal === 'True' && int(s.codigo) > 0) || {}).codigo);
		return {
			box: int(b.box), nome: txt(b.nome) || `Box ${b.box}`, coeficiente: Number(b.coeficiente) || 0,
			socios: dele.map((s) => ({ codigo: int(s.codigo) || principalDoBox, quota: Number(s.quota) || 0 })).filter((s) => s.codigo > 0).map((s) => {
				const f = cadastro.get(s.codigo) || { nome: '', cliente: 0, agrupar: false };
				return { ...s, ...f, falta: enderecos.get(f.cliente) || [] };
			}),
		};
	});
}

/** Calcula a prévia como está agora. */
async function calcular(ordem, transaction) {
	const { servico, clienteDiferenca } = await parametrosDaChamada(transaction);
	if (!servico) throw new ErroOrdem('invalido', SEM_SERVICO);
	return { ...calc.calcularPrevia({ valor: ordem.valor, clienteDiferenca, boxes: await boxesDaChamada(transaction) }), clienteDiferenca };
}

const decimal = (v, casas) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: casas });
const MENSAGEM_COEFICIENTE = (soma) => `Os coeficientes de chamada de capital dos boxes ativos somam ${decimal(soma, 7)}, e precisam somar 1. Acerte em Shopping > Boxes.`;

/** O que está pendente ou merece aviso, em texto. */
function mensagens(r) {
	const proprietario = (p) => `Proprietário ${p.proprietario}${p.nome ? ` - ${p.nome}` : ''}`;
	const pendencias = r.pendencias.map((p) => {
		if (p.tipo === 'coeficiente') return MENSAGEM_COEFICIENTE(p.soma);
		if (p.tipo === 'sem_dono') return `${p.nome}: sem proprietário no cadastro do box (R$ ${fmt(p.valor)} sem cobrar).`;
		if (p.tipo === 'quota_acima') return `${p.nome}: as quotas dos proprietários somam ${decimal(p.soma, 2)}%, acima de 100%.`;
		if (p.tipo === 'endereco') return `${proprietario(p)}: o cliente ${p.cliente} está sem ${p.falta.join(', ').replace(/, ([^,]*)$/, ' e $1')} no cadastro.`;
		return `${proprietario(p)}: não tem cliente vinculado (Cadastros > Fornecedores).`;
	});
	if (r.diferenca && r.soma_coeficientes === 1) {
		pendencias.push(`${r.diferenca > 0 ? 'Faltam' : 'Sobram'} R$ ${fmt(Math.abs(r.diferenca))} para fechar com o valor da ordem. ${r.clienteDiferenca > 0
			? `O cliente da diferença (${r.clienteDiferenca}) não está entre os cobrados: escolha outro` : 'Escolha o cliente da diferença'} em Parâmetros do sistema > Shopping.`);
	}
	const avisos = r.avisos.map((a) => {
		if (a.tipo === 'ajuste') return `Arredondamento: R$ ${fmt(Math.abs(a.valor))} ${a.valor > 0 ? 'a mais' : 'a menos'} para ${a.proprietario_nome || `o proprietário ${a.proprietario}`} (${a.nome}), para fechar com o valor da ordem.`;
		return `${a.nome}: as quotas dos proprietários somam ${decimal(a.soma, 2)}%, e não 100%. O último proprietário ficou com o resto.`;
	});
	return { pendencias, avisos };
}

// ---------------------------------------------------------------- prévia

/** Gera (ou refaz) a prévia da ordem. Devolve { antes, depois, linhas }. */
async function gerarPrevia(id, { filtroFilial = '' } = {}) {
	const codigo = codigoReal(id);
	const { antes, linhas } = await principal.transaction(async (transaction) => {
		const ordem = await travarOrdem(codigo, filtroFilial, transaction);
		await exigirAberta(ordem, 'refazer a prévia', transaction);
		const r = await calcular(ordem, transaction);
		if (r.soma_coeficientes !== 1) throw new ErroOrdem('invalido', `A prévia não foi gerada. ${MENSAGEM_COEFICIENTE(r.soma_coeficientes)}`, { soma_coeficientes: r.soma_coeficientes });
		if (!r.linhas.length) throw new ErroOrdem('invalido', 'Nenhum box tem o que cobrar nesta ordem. Confira os proprietários dos boxes.', { erros: mensagens(r).pendencias });
		await apagarPrevia(codigo, transaction);
		const dia = hoje();
		await inserirVarias('shp_chamadacap_previa', ['ID_ORDEM', 'ID_PROPRIETARIO', 'ID_BOX', 'QUOTA_SOCIO', 'VALOR_CALCULADO', 'COEFICIENTE', 'ID_CLIENTE', 'DATA_CADASTRO'],
			r.linhas.map((l) => [codigo, l.proprietario, l.box, l.quota, l.calculado, l.coeficiente, l.cliente, dia]), transaction);
		await executar('UPDATE shp_ordens_chamadacap SET TOTAL_CALCULADO = :total WHERE CODIGO = :codigo', { total: r.total_calculado, codigo }, transaction);
		return { antes: ordem, linhas: r.linhas.length };
	});
	return { antes, depois: await ler(codigo), linhas };
}

/** Linhas gravadas da prévia, com os nomes e, na ordem definitiva, o agrupamento usado e o título. */
async function linhasGravadas(codigo, transaction) {
	const linhas = await consultar(`SELECT P.ID_BOX box, TRIM(B.NUMERO) box_nome, P.ID_PROPRIETARIO proprietario, TRIM(F.RAZAO_SOCIAL) proprietario_nome, P.ID_CLIENTE cliente, TRIM(C.NOME) cliente_nome,
			TRIM(C.CPF) cliente_documento, P.QUOTA_SOCIO quota, P.COEFICIENTE coeficiente, P.VALOR_CALCULADO calculado, COALESCE(D.AGRUPADO, F.AGRUP_CHAMADACAP, 'N') agrupar, V.titulo titulo_codigo,
			TRIM(R.DOCUMENTO) titulo, R.VALOR titulo_valor, IF(R.DATA_PGTO > '1900-01-01', 'S', 'N') titulo_pago
		FROM shp_chamadacap_previa P LEFT JOIN boxes B ON B.ID_BOX = P.ID_BOX LEFT JOIN ${PUB()}.cad_forn F ON F.CODIGO = P.ID_PROPRIETARIO LEFT JOIN ${PUB()}.cad_clie C ON C.CODIGO = P.ID_CLIENTE
		LEFT JOIN shp_chamadacap_definitivo D ON D.ID = P.ID_DEFINITIVO AND D.ID_ORDEM = P.ID_ORDEM
		LEFT JOIN (SELECT ID_BOX, ID_PROPRIETARIO, MAX(ID_CT_RECEB) titulo FROM shp_chamadacap_box WHERE ID_ORDEM = :codigo GROUP BY ID_BOX, ID_PROPRIETARIO) V ON V.ID_BOX = P.ID_BOX AND V.ID_PROPRIETARIO = P.ID_PROPRIETARIO
		LEFT JOIN ${FIN()}.ct_receb R ON R.CODIGO = V.titulo AND V.titulo > 0
		WHERE P.ID_ORDEM = :codigo ORDER BY P.ID_PREVIA`, { codigo }, transaction);
	return linhas.map((l) => ({
		box: int(l.box), box_nome: txt(l.box_nome) || `box excluído (${l.box})`, proprietario: int(l.proprietario), proprietario_nome: txt(l.proprietario_nome) || `Fornecedor ${l.proprietario}`,
		cliente: int(l.cliente), cliente_nome: txt(l.cliente_nome), cliente_documento: txt(l.cliente_documento), quota: Number(l.quota) || 0, coeficiente: Number(l.coeficiente) || 0,
		calculado: Number(l.calculado) || 0, agrupar: l.agrupar === 'S', titulo_codigo: l.titulo ? int(l.titulo_codigo) : 0, titulo: txt(l.titulo), titulo_valor: Number(l.titulo_valor) || 0, titulo_pago: l.titulo_pago === 'S' ? 'S' : 'N',
	}));
}

/** Situação da prévia gravada diante do cálculo de agora. */
async function conferirPrevia(ordem, linhas, transaction) {
	const r = await calcular(ordem, transaction);
	return { calculo: r, desatualizada: calc.assinatura(r.linhas) !== calc.assinatura(linhas), ...mensagens(r) };
}

/**
 * Prévia da ordem para a tela e para o relatório: um bloco por proprietário, com os boxes dele e os títulos que serão (ou
 * foram) gerados. `desatualizada`, `pendencias` e `avisos` vêm do cálculo refeito na hora (só na ordem não definitiva).
 */
async function lerPrevia(id, { filtroFilial = '' } = {}) {
	const ordem = await ler(codigoReal(id), filtroFilial);
	const linhas = await linhasGravadas(ordem.numero);
	const definitiva = ordem.definitivo === 'S';
	const conferencia = definitiva || !linhas.length ? { desatualizada: false, pendencias: [], avisos: [] } : await conferirPrevia(ordem, linhas).catch((e) => {
		if (e instanceof ErroOrdem) return { desatualizada: true, pendencias: [e.message], avisos: [] };
		throw e;
	});
	const titulos = calc.montarTitulos(linhas);
	const proprietarios = [];
	for (const t of titulos) {
		let p = proprietarios.find((x) => x.proprietario === t.proprietario);
		if (!p) {
			const [l] = t.linhas;
			p = { proprietario: t.proprietario, nome: t.proprietario_nome, cliente: t.cliente, cliente_nome: l.cliente_nome, cliente_documento: l.cliente_documento, agrupado: t.agrupado ? 'S' : 'N', titulos: 0, total: 0, linhas: [] };
			proprietarios.push(p);
		}
		p.titulos += 1;
		p.total = reais(cent(p.total) + cent(t.valor));
		p.linhas.push(...t.linhas.map(({ agrupar, proprietario, proprietario_nome: nome, cliente, cliente_nome: clienteNome, cliente_documento: documento, ...l }) => l));
	}
	proprietarios.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
	return {
		ordem, gerada: linhas.length ? 'S' : 'N', proprietarios,
		totais: { calculado: reais(linhas.reduce((t, l) => t + cent(l.calculado), 0)), boxes: new Set(linhas.map((l) => l.box)).size, proprietarios: proprietarios.length, titulos: titulos.length },
		desatualizada: conferencia.desatualizada ? 'S' : 'N', pendencias: conferencia.pendencias, avisos: conferencia.avisos,
	};
}

/** Resumo para a prévia lateral da listagem; os títulos só com a permissão (nulos sem ela). */
async function resumo(id, { filtroFilial = '', verTitulos = false } = {}) {
	const { proprietarios, ...p } = await lerPrevia(id, { filtroFilial });
	const [t] = verTitulos ? await consultar(`SELECT COUNT(*) quantidade, COALESCE(SUM(r.VALOR), 0) valor, COALESCE(SUM(r.VALOR_PAGO), 0) recebido, COALESCE(SUM(IF(r.DATA_PGTO > '1900-01-01', 0, 1)), 0) em_aberto
		FROM ${FIN()}.ct_receb r WHERE r.CODIGO IN (SELECT v.ID_CT_RECEB FROM shp_chamadacap_box v WHERE v.ID_ORDEM = :codigo AND v.ID_CT_RECEB > 0)`, { codigo: p.ordem.numero }) : [null];
	return {
		...p.ordem, gerada: p.gerada, desatualizada: p.desatualizada, pendencias: p.pendencias, avisos: p.avisos, totais: p.totais,
		titulos: t && Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Number(v) || 0])),
	};
}

// ---------------------------------------------------------------- definitivo e estorno

/** Gera os títulos da ordem (definitivo). Devolve { antes, depois, titulos, avisos }. */
async function gerarDefinitivo(id, { filtroFilial = '', usuario = 0 } = {}) {
	const codigo = codigoReal(id);
	const r = await principal.transaction(async (transaction) => {
		const ordem = await travarOrdem(codigo, filtroFilial, transaction);
		await exigirAberta(ordem, 'gerar de novo', transaction);
		const gravadas = await linhasGravadas(codigo, transaction);
		if (!gravadas.length) throw new ErroOrdem('invalido', 'Gere a prévia antes do definitivo.');
		const conferencia = await conferirPrevia(ordem, gravadas, transaction);
		if (conferencia.pendencias.length) {
			throw new ErroOrdem('invalido', `Os títulos não foram gerados. ${conferencia.pendencias.slice(0, 10).join(' ')}${conferencia.pendencias.length > 10 ? ` E mais ${conferencia.pendencias.length - 10}.` : ''}`, { erros: conferencia.pendencias });
		}
		if (conferencia.desatualizada) throw new ErroOrdem('em_uso', 'Os boxes, os proprietários ou os clientes mudaram depois da prévia. Gere a prévia de novo e confira antes do definitivo.', { desatualizada: true });
		const tipo = await tipoRecebimento(ordem.tipo_recebimento, ordem.filial, transaction);
		if (!tipo) throw new ErroOrdem('invalido', 'O tipo de recebimento da ordem não existe mais. Altere a ordem e escolha outro.');
		if (!(await nomesDosPlanos([ordem.plano_financeiro], transaction))[ordem.plano_financeiro]) throw new ErroOrdem('invalido', 'O plano financeiro da ordem não existe mais ou deixou de receber lançamentos. Altere a ordem e escolha outro.');

		const titulos = calc.montarTitulos(conferencia.calculo.linhas);
		const [empresa] = await consultar('SELECT TIPO_EQUIFAX equifax FROM empresas WHERE FILIAL = :filial', { filial: ordem.filial }, transaction);
		const comAcrescimo = new Set((await consultar(`SELECT CODIGO codigo FROM ${PUB()}.cad_clie WHERE CODIGO IN (:lista) AND COBRAR_ACRESC = 'S'`, { lista: [...new Set(titulos.map((t) => t.cliente))] }, transaction)).map((c) => int(c.codigo)));
		const usados = new Set((await consultar(`SELECT TRIM(DOCUMENTO) documento FROM ${FIN()}.ct_receb WHERE DOCUMENTO LIKE :inicio`, { inicio: `CAP${String(codigo).padStart(3, '0')}/%` }, transaction)).map((d) => txt(d.documento)));
		const comuns = {
			filial: ordem.filial, vencimento: ordem.vencimento, equifax: txt(empresa && empresa.equifax) || '0', plano: ordem.plano_financeiro, centro: ordem.centro_custo, recebimento: tipo.codigo, usuario: int(usuario),
			data: ordem.data_fatur, caixa: await caixaAberto(transaction, int(usuario)), competencia: `${ordem.data_fatur.slice(5, 7)}/${ordem.data_fatur.slice(0, 4)}`,
		};
		const gerados = [];
		for (const t of titulos) {
			const documento = calc.documento({ ordem: codigo, cliente: t.cliente, box: t.box }, usados);
			// baixas-somente-leitura: título novo em aberto (VALOR_PAGO 0, sem data de pagamento); COD_CAIXA é o caixa aberto do usuário, como o desktop
			const titulo = await inserir(`INSERT INTO ${FIN()}.ct_receb (FILIAL, DOCUMENTO, CLIENTE, BOX, VALOR, ACRESCIMO, VENCIMENTO, TIPO_EQUIFAX, HISTORICO, CENTRO_CUSTO, SERIE, DEPART, VALOR_PAGO, DATA_PGTO,
					TIPO_RECEBIMENTO, IMPRESSO, EM_REMESSA, PARCIAL, VENDEDOR, DATA_LANCAMENTO, DESCONTO, JUROS, CHAVE_MVTO, PARCELA, NUM_BLOQUETO, DATA_DESCONTO, CONTA_DESCONTO, SITUACAO, INADIMPLENCIA,
					CARTORIO, CAUCAO, AGRUP_ORIGEM, COD_CAIXA, OBS_PERDIDO, COMPETENCIA, AGRUP_DESTINO)
				VALUES (:filial, :documento, :cliente, :box, :valor, :acrescimo, :vencimento, :equifax, :historico, :plano, 0, :centro, 0, 0, :recebimento, 'N', 'N', 'N', :usuario, :data, 0, 0, 0, 1,
					'', 0, 0, '', 0, 0, 0, 0, :caixa, '', :competencia, 0)`, {
				...comuns, documento, cliente: t.cliente, box: t.box, valor: t.valor, acrescimo: comAcrescimo.has(t.cliente) ? tipo.acrescimo : 0,
				historico: calc.historico({ ordem: codigo, descricao: ordem.descricao, agrupado: t.agrupado, linhas: t.linhas }),
			}, transaction);
			await inserirVarias('shp_chamadacap_box', ['ID_ORDEM', 'ID_BOX', 'ID_CT_RECEB', 'ID_PROPRIETARIO'], t.boxes.map((b) => [codigo, b, titulo, t.proprietario]), transaction);
			const definitivo = await inserir(`INSERT INTO shp_chamadacap_definitivo (ID_ORDEM, ID_PROPRIETARIO, ID_BOX, QUOTA_SOCIO, VALOR_CALCULADO, AGRUPADO, DATA_CADASTRO)
				VALUES (:codigo, :proprietario, :box, :quota, :valor, :agrupado, :hoje)`, { codigo, proprietario: t.proprietario, box: t.box, quota: t.quota, valor: t.valor, agrupado: t.agrupado ? 'S' : 'N', hoje: hoje() }, transaction);
			await executar('UPDATE shp_chamadacap_previa SET ID_DEFINITIVO = :definitivo WHERE ID_ORDEM = :codigo AND ID_PROPRIETARIO = :proprietario AND ID_BOX IN (:boxes)',
				{ definitivo, codigo, proprietario: t.proprietario, boxes: t.boxes }, transaction);
			gerados.push({ codigo: titulo, documento, cliente: t.cliente, proprietario: t.proprietario, valor: t.valor, boxes: t.box_nomes });
		}
		await executar("UPDATE shp_ordens_chamadacap SET DEFINITIVO = 'S', TOTAL_CALCULADO = :total WHERE CODIGO = :codigo", { total: conferencia.calculo.total_calculado, codigo }, transaction);
		return { antes: ordem, avisos: conferencia.avisos, titulos: gerados };
	});
	return { ...r, depois: await ler(codigo) };
}

/** Estorna a ordem: apaga os títulos e a prévia. Devolve { antes, depois, titulos }. */
async function estornar(id, { filtroFilial = '' } = {}) {
	const codigo = codigoReal(id);
	const r = await principal.transaction(async (transaction) => {
		const ordem = await travarOrdem(codigo, filtroFilial, transaction);
		const titulos = await titulosDaOrdem(codigo, transaction);
		if (ordem.definitivo !== 'S' && !titulos.length) throw new ErroOrdem('em_uso', `A ordem ${codigo} não é definitiva: não há o que estornar.`);
		if (titulos.length) await consultar(`SELECT CODIGO FROM ${FIN()}.ct_receb WHERE CODIGO IN (:titulos) FOR UPDATE`, { titulos }, transaction);
		barrar(await impedimentos([], titulos, transaction), `A ordem ${codigo}`);
		await apagarTitulos(titulos, transaction);
		await apagarPrevia(codigo, transaction);
		await executar("UPDATE shp_ordens_chamadacap SET DEFINITIVO = 'N' WHERE CODIGO = :codigo", { codigo }, transaction);
		return { antes: ordem, titulos: titulos.length };
	});
	return { ...r, depois: await ler(codigo) };
}

module.exports = {
	ErroOrdem, SITUACOES, codigoReal, contar, descrever, br, fmt, listar, ler, opcoesDaEmpresa, situacaoDoCadastro, incluir, alterar, excluir, gerarPrevia, lerPrevia, resumo, gerarDefinitivo, estornar,
};
