/*
 * Parâmetros de e-mail da NF-e e do CT-e (Empresas > Parâmetros da empresa > Regras das telas), gravados em param_nfe,
 * param_cte e empresas.GERAR_PDF (services/parametro/documento_parametros.js). Sem banco.
 * Rodar: npx jest test/geral/parametros_documento
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', banco: (n) => `x_${n}`, config: () => '', multiEmpresa: () => false }));

const principal = require('../../databases/sq_principal');
const { todos, ASSUNTOS } = require('../../utils/parametros_catalogo');
const doc = require('../../services/parametro/documento_parametros');

const cat = todos('empresa');
const CHAVES = Object.keys(ASSUNTOS.email_documentos.empresa);
const banco = ({ nfe = [], cte = [], semCte = false } = {}) => principal.query.mockImplementation(async (sql) => {
	const tabela = (sql.match(/x_principal\.(param_\w+)/) || [])[1];
	if (/SHOW COLUMNS/.test(sql)) {
		if (semCte && tabela === 'param_cte') throw new Error('tabela não existe');
		return CHAVES.filter((k) => cat[k].tabela === tabela).map((k) => ({ Field: cat[k].coluna }));
	}
	if (/^SELECT/.test(sql)) return tabela === 'param_cte' ? cte : nfe;
	return [];
});
beforeEach(() => principal.query.mockReset());

test('catálogo: cada um com rótulo, explicação e coluna; GERAR_PDF fica no cadastro da empresa', () => {
	expect(CHAVES).toHaveLength(7);
	CHAVES.forEach((k) => { expect(cat[k].rotulo).toBeTruthy(); expect(cat[k].ajuda.length).toBeGreaterThan(60); });
	expect(CHAVES.filter((k) => doc.ehDocumento(cat[k]))).toHaveLength(6);
	expect(doc.ehDocumento(cat.GERAR_PDF)).toBe(false);
});

test('ler: valor da empresa, a primeira linha se houver repetida, e o padrão sem linha', async () => {
	banco({ nfe: [{ filial: 1, nfe_enviar_email: 'S', nfe_email_titulo: null }, { filial: 1, nfe_enviar_email: 'N' }], cte: [{ filial: 2, cte_enviar_email: 'S' }] });
	const de = await doc.ler(cat, [1, 2]);
	expect(de(1)).toMatchObject({ nfe_enviar_email: 'S', nfe_email_titulo: 'CHAVE', cte_enviar_email: 'N' });
	expect(de(2)).toMatchObject({ nfe_enviar_email: 'N', cte_enviar_email: 'S' });
});

test('base sem a tabela: problema na gravação, padrão na leitura', async () => {
	banco({ semCte: true });
	expect((await doc.ler(cat, 1))(1).cte_enviar_email).toBe('N');
	expect(await doc.problemas(cat, { cte_enviar_email: 'S', nfe_enviar_email: 'S' })).toEqual([expect.stringMatching(/CT-e.*não existe nesta base/)]);
});

test('gravar: cria a linha da empresa só quando falta e mexe só nos campos enviados', async () => {
	banco({ nfe: [{ FILIAL: 1 }] });
	await doc.gravar(cat, { nfe_enviar_email: 'N', cte_enviar_email: 'S' }, 1);
	const escritas = principal.query.mock.calls.map(([s, o]) => [s, o.replacements]).filter(([s]) => /^(INSERT|UPDATE)/.test(s));
	expect(escritas).toEqual([
		['UPDATE x_principal.param_nfe SET ENVIAR_EMAIL = :nfe_enviar_email WHERE FILIAL = :filial', { filial: 1, nfe_enviar_email: 'N' }],
		['INSERT INTO x_principal.param_cte (FILIAL) VALUES (:filial)', { filial: 1 }],
		['UPDATE x_principal.param_cte SET ENVIAR_EMAIL = :cte_enviar_email WHERE FILIAL = :filial', { filial: 1, cte_enviar_email: 'S' }],
	]);
});
