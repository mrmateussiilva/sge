from django.db import migrations


def remover_evento_legado(apps, schema_editor):
    """`estoque.low` (em português) é um resto antigo: o sistema só dispara `stock.low`."""
    NotificationEventConfig = apps.get_model('notifications', 'NotificationEventConfig')
    NotificationEventConfig.objects.filter(event='estoque.low').delete()


class Migration(migrations.Migration):

    dependencies = [
        ('notifications', '0006_notificationeventconfig_audiences'),
    ]

    operations = [
        migrations.RunPython(remover_evento_legado, migrations.RunPython.noop),
    ]
