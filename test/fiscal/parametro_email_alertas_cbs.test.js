/*
 * Parâmetros da empresa do e-mail dos alertas da CBS (docs/fiscal/email_alertas_cbs.md, decisões 1 e 3): catálogo
 * (assunto alertas_cbs, nível empresa, empresa_parametros) e a validação dos e-mails adicionais na gravação
 * (controllers/parametro/parametros_sistema.js: 422 listando os inválidos). Sem banco.
 * Rodar: npx jest test/fiscal/parametro_email_alertas_cbs
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'x', banco: (n) => `x_${n}`, config: () => '', multiEmpresa: () => false, porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({ listar: jest.fn(async () => []), validar: jest.fn(async () => []) }));

const { ASSUNTOS, todos } = require('../../utils/parametros_catalogo');
const { _teste: t } = require('../../controllers/parametro/parametros_sistema');

const cat = todos('empresa');

test('catálogo: os dois no assunto "Contábil: alertas da CBS", só do MaestriaTech', () => {
	expect(ASSUNTOS.alertas_cbs.empresa.cbs_alerta_email).toMatchObject({ tipo: 'sn', padrao: 'N', tabela: 'empresa_parametros' });
	expect(cat.cbs_alerta_email_adicionais).toMatchObject({ tipo: 'texto', formato: 'emails', max: 255, tabela: 'empresa_parametros' });
	expect(cat.cbs_alerta_email.ajuda).toMatch(/Painel da CBS/);
	expect(cat.cbs_alerta_email_adicionais.ajuda).toMatch(/nunca os alertas críticos/);
});

test('e-mails adicionais: normaliza com "; " e sem repetir', () => {
	const r = t.validar(cat, { cbs_alerta_email_adicionais: 'contador@exemplo.com.br,fiscal@exemplo.com.br;CONTADOR@exemplo.com.br' });
	expect(r.problemas || r.erros || []).toEqual([]);
	expect(r.valores.cbs_alerta_email_adicionais).toBe('contador@exemplo.com.br; fiscal@exemplo.com.br');
});

test('e-mails adicionais inválidos ou mais de 5: problema com os inválidos listados', () => {
	const r = t.validar(cat, { cbs_alerta_email_adicionais: 'ok@exemplo.com.br; sem-arroba; x@y' });
	expect(JSON.stringify(r)).toMatch(/E-mails adicionais para os alertas da CBS: e-mail inválido \(sem-arroba, x@y\)/);
	const r2 = t.validar(cat, { cbs_alerta_email_adicionais: 'a@x.com;b@x.com;c@x.com;d@x.com;e@x.com;f@x.com' });
	expect(JSON.stringify(r2)).toMatch(/no máximo 5 e-mails/);
});

test('envio ligado: S/N', () => {
	expect(t.validar(cat, { cbs_alerta_email: 'S' }).valores.cbs_alerta_email).toBe('S');
	expect(JSON.stringify(t.validar(cat, { cbs_alerta_email: 'talvez' }))).toMatch(/use Sim ou Não/);
});
