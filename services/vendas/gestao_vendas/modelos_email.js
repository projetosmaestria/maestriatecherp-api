const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const t = require('./tabelas');
const regras = require('./modelo_email_regras');
const { hoje } = require('./cadastro_simples');

/*
 * Configuração Modelo Email (TFRM_ConsultaConfiguracaoModelosEmail / TFRM_CadastroConfiguracaoModeloEmail do desktop):
 * modelos de texto com tags (principal.configuracao_modelo_email), usados no Enviar Email Personalizado.
 * ctx: { filiais (condição sobre m.LIG_ID_FILIAL), empresas (lista liberada; null = todas) }.
 *
 * Diferenças do desktop (erros corrigidos):
 * - alterar mantém a empresa e a data de cadastro do modelo (o desktop trocava pela empresa logada e pela data do dia)
 *   e o destinatário gravado (o desktop voltava para "Clientes" quem não mexia no campo);
 * - o formato (texto ou HTML) é escolhido no cadastro e vale no envio (no desktop o campo ficava escondido e o envio
 *   escolhia ao acaso);
 * - a lista mostra só os modelos das empresas liberadas, em ordem, e a prévia acompanha o modelo escolhido;
 * - a descrição é gravada como o usuário digitou, sem forçar maiúsculas.
 */

const DATA = (col) => `IF(${col} IS NULL OR ${col} = '0000-00-00', '', DATE_FORMAT(${col}, '%Y-%m-%d'))`;

function paraTela(l, { comConteudo = false } = {}) {
	const r = {
		id: Number(l.id), descricao: l.descricao || '', empresa: Number(l.empresa) || 0, empresa_nome: l.empresa_nome || '',
		formato: l.formato === 'H' ? 'H' : 'M', destinatario: l.destinatario === 'F' ? 'F' : 'C', data_cadastro: l.data_cadastro || '',
	};
	if (comConteudo) r.configuracao = regras.desfazerEscape(regras.deCp1252(l.configuracao));
	return r;
}

const COLUNAS = `m.ID id, TRIM(m.DESCRICAO) descricao, m.LIG_ID_FILIAL empresa, TRIM(e.NOME_REDUZ) empresa_nome, m.FORMATO formato, m.TIPO_DESTINATARIO destinatario,
	${DATA('m.DATA_CADASTRO')} data_cadastro`;
const fonte = () => `FROM ${b.PRI()}.configuracao_modelo_email m LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = m.LIG_ID_FILIAL`;

async function listar(q = {}, ctx) {
	const partes = ['m.ID <> 0'];
	const params = {};
	const dest = String(q.destinatario || '').toUpperCase();
	if (t.DESTINATARIOS[dest]) { partes.push('m.TIPO_DESTINATARIO = :dest'); params.dest = dest; }
	const txt = String(q.texto || '').trim();
	if (txt) { partes.push('m.DESCRICAO LIKE :txt'); params.txt = `%${txt}%`; }
	if (Number(q.empresa)) { partes.push('m.LIG_ID_FILIAL = :empresa'); params.empresa = Number(q.empresa); }
	const where = `${partes.join(' AND ')} ${ctx.filiais || ''}`;
	const limite = Number(q.limit) === -1 ? `LIMIT ${t.LIMITES.exportacao}` : `LIMIT ${Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 500)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`;
	const [[c], linhas] = await Promise.all([
		b.consultar(`SELECT COUNT(*) total ${fonte()} WHERE ${where}`, params),
		b.consultar(`SELECT ${COLUNAS} ${fonte()} WHERE ${where} ORDER BY m.DESCRICAO, m.ID ${limite}`, params),
	]);
	return { total: Number(c.total) || 0, data: linhas.map((l) => paraTela(l)) };
}

async function ler(id, ctx, tr = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT ${COLUNAS}, m.CONFIGURACAO configuracao ${fonte()} WHERE m.ID = :id ${ctx.filiais || ''}${travar ? ' FOR UPDATE' : ''}`, { id: Number(id) || 0 }, tr);
	if (!l) throw new ErroBaixa(404, 'Modelo de e-mail não encontrado (ou de uma empresa não liberada para você).');
	const r = paraTela(l, { comConteudo: true });
	return { ...r, tags_sem_valor: regras.semValor(r.configuracao) };
}

function validar(body = {}, ctx) {
	const d = {
		descricao: String(body.descricao ?? '').trim().replace(/\s+/g, ' '),
		destinatario: String(body.destinatario || 'C').toUpperCase(),
		formato: String(body.formato || 'M').toUpperCase(),
		empresa: Number(body.empresa) || 0,
		configuracao: String(body.configuracao ?? ''),
	};
	const problemas = [];
	if (!d.descricao) problemas.push('Favor preencher o campo da descrição!');
	if (d.descricao.length > t.LIMITES.descricao) problemas.push(`A descrição tem até ${t.LIMITES.descricao} caracteres.`);
	if (!t.DESTINATARIOS[d.destinatario]) problemas.push('Destinatário: Clientes ou Fornecedores.');
	if (!t.FORMATOS[d.formato]) problemas.push('Formato: Texto ou HTML.');
	if (!d.empresa) problemas.push('Escolha a empresa do modelo.');
	else if (ctx.empresas && !ctx.empresas.includes(d.empresa)) problemas.push(`A empresa ${d.empresa} não está liberada para você.`);
	if (!d.configuracao.trim()) problemas.push('Escreva o texto do modelo.');
	if (d.configuracao.length > t.LIMITES.mensagem) problemas.push('O texto do modelo é grande demais.');
	return { d, problemas };
}

async function salvar(id, body, ctx) {
	const { d, problemas } = validar(body, ctx);
	if (problemas.length) throw new ErroBaixa(422, problemas.join(' '));
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const antes = id ? await ler(id, ctx, tr, { travar: true }) : null;
		const params = { ...d, configuracao: regras.paraCp1252(regras.escapar(d.configuracao)) };
		let codigo = antes ? antes.id : 0;
		if (antes) {
			await b.executar(`UPDATE ${b.PRI()}.configuracao_modelo_email SET DESCRICAO = :descricao, LIG_ID_FILIAL = :empresa, CONFIGURACAO = :configuracao, FORMATO = :formato,
				TIPO_DESTINATARIO = :destinatario WHERE ID = :id`, { ...params, id: codigo }, tr);
		} else {
			codigo = await b.inserir(`INSERT INTO ${b.PRI()}.configuracao_modelo_email (DESCRICAO, LIG_ID_FILIAL, CONFIGURACAO, FORMATO, DATA_CADASTRO, TIPO_DESTINATARIO)
				VALUES (:descricao, :empresa, :configuracao, :formato, :hoje, :destinatario)`, { ...params, hoje: hoje() }, tr);
		}
		return { antes, depois: await ler(codigo, ctx, tr) };
	});
}

async function excluir(id, ctx) {
	return b.emTransacao(ctx.tr || null, async (tr) => {
		const antes = await ler(id, ctx, tr, { travar: true });
		await b.executar(`DELETE FROM ${b.PRI()}.configuracao_modelo_email WHERE ID = :id`, { id: antes.id }, tr);
		return { antes };
	});
}

/** Prévia com valores de exemplo (o Visualizar do cadastro do desktop). */
const previa = (configuracao, dataHoje) => regras.aplicar(String(configuracao ?? ''), regras.valores({ ...regras.EXEMPLO, hoje: dataHoje }));

module.exports = { listar, ler, validar, salvar, excluir, previa };
